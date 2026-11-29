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

class WebhookDeliveryWorker(
    private val repository: WebhookQueueRepository,
    private val sender: BatchWebhookSender,
    private val clock: Clock,
) {
    fun processDueDeliveries(limit: Int = DEFAULT_LIMIT): WebhookWorkerResult {
        val now = Instant.now(clock)
        val claimed = repository.claimDue(limit.coerceIn(1, MAX_LIMIT), now, now.minus(STALE_LEASE_TIMEOUT))
        if (claimed.isEmpty()) return WebhookWorkerResult(claimed = 0, sent = 0, retried = 0, failed = 0)

        val outcomes = claimed.chunked(BATCH_SIZE).flatMap(::processChunk)
        return WebhookWorkerResult(
            claimed = claimed.size,
            sent = outcomes.count { it == Outcome.SENT },
            retried = outcomes.count { it == Outcome.RETRIED },
            failed = outcomes.count { it == Outcome.FAILED },
        )
    }

    private fun processChunk(chunk: List<ClaimedWebhookDelivery>): List<Outcome> {
        val batchResult =
            try {
                sender.sendBatch(chunk)
            } catch (exception: Exception) {
                val failedAt = Instant.now(clock)
                val error = exception.message.orEmpty().ifBlank { exception::class.simpleName.orEmpty() }
                val isPermanentFailure = exception is BatchWebhookException && !exception.retryable
                return if (isPermanentFailure) {
                    chunk.map { failPermanently(it, failedAt, error, exception) }
                } else {
                    chunk.map { failTransiently(it, failedAt, error, exception) }
                }
            }

        val completedAt = Instant.now(clock)
        return chunk.map { delivery ->
            when (delivery.id) {
                in batchResult.sent -> recordSent(delivery, batchResult.sent[delivery.id], completedAt)
                in batchResult.failed -> failPermanently(delivery, completedAt, batchResult.failed.getValue(delivery.id))
                else -> failTransiently(delivery, completedAt, MISSING_RECEIPT_ERROR)
            }
        }
    }

    private fun recordSent(
        delivery: ClaimedWebhookDelivery,
        receiptId: String?,
        sentAt: Instant,
    ): Outcome =
        try {
            repository.markSent(delivery.lease(), receiptId, sentAt)
            logger.info("Webhook delivered endpointId={} deliveryId={}", delivery.endpointId, delivery.id)
            Outcome.SENT
        } catch (exception: Exception) {
            logger.error(
                "Webhook delivered remotely but failed to persist status endpointId={} deliveryId={}",
                delivery.endpointId,
                delivery.id,
                exception,
            )
            Outcome.PERSIST_FAILED
        }

    private fun failPermanently(
        delivery: ClaimedWebhookDelivery,
        failedAt: Instant,
        error: String,
        exception: Exception? = null,
    ): Outcome {
        repository.markFailedPermanently(delivery.lease(), PermanentWebhookFailure(failedAt, error))
        logPermanentFailure(delivery, exception)
        return Outcome.FAILED
    }

    private fun failTransiently(
        delivery: ClaimedWebhookDelivery,
        failedAt: Instant,
        error: String,
        exception: Exception? = null,
    ): Outcome {
        val nextAttempts = delivery.attempts + 1
        val nextAttemptAt = failedAt.plus(retryDelayForAttempt(nextAttempts))
        repository.markFailed(delivery.lease(), RetryableWebhookFailure(failedAt, nextAttemptAt, error, MAX_ATTEMPTS))
        val isTerminalFailure = nextAttempts >= MAX_ATTEMPTS
        if (isTerminalFailure) {
            logPermanentFailure(delivery, exception)
            return Outcome.FAILED
        }
        logger.warn(
            "Webhook delivery failed, queued for retry endpointId={} deliveryId={} attempt={}",
            delivery.endpointId,
            delivery.id,
            nextAttempts,
        )
        return Outcome.RETRIED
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

    private enum class Outcome {
        SENT,
        RETRIED,
        FAILED,
        PERSIST_FAILED,
    }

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
