package com.acme.webhooks

import com.acme.webhooks.port.BatchWebhookException
import com.acme.webhooks.port.BatchWebhookSender
import com.acme.webhooks.port.ClaimedWebhookDelivery
import com.acme.webhooks.port.DeliveryLease
import com.acme.webhooks.port.PermanentWebhookFailure
import com.acme.webhooks.port.RetryableWebhookFailure
import com.acme.webhooks.port.WebhookQueueRepository
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.UUID

class WebhookDeliveryWorker(
    private val repository: WebhookQueueRepository,
    private val sender: BatchWebhookSender,
    private val clock: Clock,
) {
    fun processDueDeliveries(limit: Int = DEFAULT_LIMIT): WebhookWorkerResult {
        val now = Instant.now(clock)
        val claimed = repository.claimDue(limit.coerceIn(1, MAX_LIMIT), now, now.minus(STALE_LEASE_TIMEOUT))
        if (claimed.isEmpty()) return WebhookWorkerResult(0, 0, 0, 0)

        var sent = 0
        var retried = 0
        var failed = 0

        claimed.chunked(BATCH_SIZE).forEach { chunk ->
            val batchResult =
                try {
                    sender.sendBatch(chunk)
                } catch (exception: Exception) {
                    val outcome = recordChunkFailure(chunk, exception)
                    retried += outcome.retried
                    failed += outcome.failed
                    return@forEach
                }

            val sentDeliveries = chunk.filter { it.id in batchResult.sent }
            val rejectedDeliveries = chunk.filter { it.id in batchResult.failed }
            val missingDeliveries = chunk.filter { it.id !in batchResult.sent && it.id !in batchResult.failed }

            sent += recordBatchSent(sentDeliveries, batchResult.sent)
            val failedAt = Instant.now(clock)
            val permanentOutcome =
                recordPermanentFailures(
                    FailureBatch(rejectedDeliveries, failedAt, { item -> batchResult.failed.getValue(item.id) }, null),
                )
            val missingOutcome =
                recordTransientFailures(
                    FailureBatch(missingDeliveries, failedAt, { MISSING_RECEIPT_ERROR }, null),
                )
            retried += permanentOutcome.retried + missingOutcome.retried
            failed += permanentOutcome.failed + missingOutcome.failed
        }
        return WebhookWorkerResult(claimed.size, sent, retried, failed)
    }

    private fun recordBatchSent(
        deliveries: List<ClaimedWebhookDelivery>,
        receiptIds: Map<UUID, String?>,
    ): Int {
        if (deliveries.isEmpty()) return 0
        val sentAt = Instant.now(clock)
        var persisted = 0
        deliveries.forEach { delivery ->
            try {
                repository.markSent(delivery.lease(), receiptIds[delivery.id], sentAt)
                persisted += 1
                logger.info("Webhook delivered endpointId={} deliveryId={}", delivery.endpointId, delivery.id)
            } catch (exception: Exception) {
                logger.error(
                    "Webhook delivered remotely but failed to persist status endpointId={} deliveryId={}",
                    delivery.endpointId,
                    delivery.id,
                    exception,
                )
            }
        }
        return persisted
    }

    private fun recordChunkFailure(
        chunk: List<ClaimedWebhookDelivery>,
        exception: Exception,
    ): FailureCounts {
        val failedAt = Instant.now(clock)
        val errorText = exception.message.orEmpty().ifBlank { exception::class.simpleName.orEmpty() }
        val isPermanentFailure = exception is BatchWebhookException && !exception.retryable
        return if (isPermanentFailure) {
            recordPermanentFailures(FailureBatch(chunk, failedAt, { errorText }, exception))
        } else {
            recordTransientFailures(FailureBatch(chunk, failedAt, { errorText }, exception))
        }
    }

    private fun recordPermanentFailures(batch: FailureBatch): FailureCounts {
        if (batch.deliveries.isEmpty()) return FailureCounts(retried = 0, failed = 0)
        batch.deliveries.forEach { delivery ->
            repository.markFailedPermanently(delivery.lease(), PermanentWebhookFailure(batch.failedAt, batch.errorFor(delivery)))
            logPermanentFailure(delivery, batch.exception)
        }
        return FailureCounts(retried = 0, failed = batch.deliveries.size)
    }

    private fun recordTransientFailures(batch: FailureBatch): FailureCounts {
        if (batch.deliveries.isEmpty()) return FailureCounts(retried = 0, failed = 0)
        var retried = 0
        var failed = 0
        batch.deliveries.forEach { delivery ->
            val nextAttempts = delivery.attempts + 1
            val nextAttemptAt = batch.failedAt.plus(retryDelayForAttempt(nextAttempts))
            repository.markFailed(
                delivery.lease(),
                RetryableWebhookFailure(batch.failedAt, nextAttemptAt, batch.errorFor(delivery), MAX_ATTEMPTS),
            )
            if (nextAttempts >= MAX_ATTEMPTS) {
                failed += 1
                logPermanentFailure(delivery, batch.exception)
            } else {
                retried += 1
                logger.warn(
                    "Webhook delivery failed, queued for retry endpointId={} deliveryId={} attempt={}",
                    delivery.endpointId,
                    delivery.id,
                    nextAttempts,
                )
            }
        }
        return FailureCounts(retried = retried, failed = failed)
    }

    private fun ClaimedWebhookDelivery.lease() = DeliveryLease(id, leasedAt)

    private fun logPermanentFailure(
        delivery: ClaimedWebhookDelivery,
        exception: Exception?,
    ) {
        if (exception != null) {
            logger.error("Webhook delivery failed permanently endpointId={} deliveryId={}", delivery.endpointId, delivery.id, exception)
        } else {
            logger.error("Webhook delivery failed permanently endpointId={} deliveryId={}", delivery.endpointId, delivery.id)
        }
    }

    private fun retryDelayForAttempt(attempt: Int): Duration = RETRY_DELAYS.getOrElse(attempt - 1) { RETRY_DELAYS.last() }

    private data class FailureCounts(
        val retried: Int,
        val failed: Int,
    )

    private data class FailureBatch(
        val deliveries: List<ClaimedWebhookDelivery>,
        val failedAt: Instant,
        val errorFor: (ClaimedWebhookDelivery) -> String,
        val exception: Exception?,
    )

    private companion object {
        private const val DEFAULT_LIMIT = 100
        private const val MAX_LIMIT = 100
        private const val BATCH_SIZE = 50
        private const val MAX_ATTEMPTS = 8
        private const val MISSING_RECEIPT_ERROR = "Missing delivery receipt from webhook gateway"
        private val STALE_LEASE_TIMEOUT = Duration.ofMinutes(5)
        private val RETRY_DELAYS =
            listOf(
                Duration.ofMinutes(1),
                Duration.ofMinutes(2),
                Duration.ofMinutes(5),
                Duration.ofMinutes(15),
                Duration.ofMinutes(30),
                Duration.ofHours(1),
                Duration.ofHours(2),
            )
        private val logger = LoggerFactory.getLogger(WebhookDeliveryWorker::class.java)
    }
}

data class WebhookWorkerResult(
    val claimed: Int,
    val sent: Int,
    val retried: Int,
    val failed: Int,
)
