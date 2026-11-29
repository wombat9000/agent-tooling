package com.acme.notifications

import com.acme.notifications.port.BatchDeliveryException
import com.acme.notifications.port.BatchNotificationSender
import com.acme.notifications.port.ClaimedDelivery
import com.acme.notifications.port.DeliveryLock
import com.acme.notifications.port.NotificationQueueRepository
import com.acme.notifications.port.PermanentDeliveryFailure
import com.acme.notifications.port.RetryableDeliveryFailure
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.Duration
import java.time.Instant

class NotificationDeliveryWorker(
    private val repository: NotificationQueueRepository,
    private val sender: BatchNotificationSender,
    private val clock: Clock,
) {
    fun processDueDeliveries(limit: Int = DEFAULT_LIMIT): DeliveryWorkerResult {
        val now = Instant.now(clock)
        val claimed = repository.claimDueDeliveries(limit.coerceIn(1, MAX_LIMIT), now, now.minus(STALE_LOCK_TIMEOUT))
        if (claimed.isEmpty()) return DeliveryWorkerResult(claimed = 0, sent = 0, retried = 0, failed = 0)

        val outcomes = claimed.chunked(BATCH_SIZE).flatMap(::processChunk)
        return DeliveryWorkerResult(
            claimed = claimed.size,
            sent = outcomes.count { it == Outcome.SENT },
            retried = outcomes.count { it == Outcome.RETRIED },
            failed = outcomes.count { it == Outcome.FAILED },
        )
    }

    private fun processChunk(chunk: List<ClaimedDelivery>): List<Outcome> {
        val batchResult =
            try {
                sender.sendBatch(chunk)
            } catch (exception: Exception) {
                val failedAt = Instant.now(clock)
                val error = exception.message.orEmpty().ifBlank { exception::class.simpleName.orEmpty() }
                val isPermanentFailure = exception is BatchDeliveryException && !exception.retryable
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
                else -> failTransiently(delivery, completedAt, MISSING_OUTCOME_ERROR)
            }
        }
    }

    private fun recordSent(
        delivery: ClaimedDelivery,
        providerMessageId: String?,
        sentAt: Instant,
    ): Outcome =
        try {
            repository.markSent(delivery.lock(), providerMessageId, sentAt)
            logger.info("Notification sent batchId={} deliveryId={}", delivery.batchId, delivery.id)
            Outcome.SENT
        } catch (exception: Exception) {
            logger.error(
                "Notification sent remotely but failed to persist status batchId={} deliveryId={}",
                delivery.batchId,
                delivery.id,
                exception,
            )
            Outcome.PERSIST_FAILED
        }

    private fun failPermanently(
        delivery: ClaimedDelivery,
        failedAt: Instant,
        error: String,
        exception: Exception? = null,
    ): Outcome {
        repository.markFailedPermanently(delivery.lock(), PermanentDeliveryFailure(failedAt, error))
        logPermanentFailure(delivery, exception)
        return Outcome.FAILED
    }

    private fun failTransiently(
        delivery: ClaimedDelivery,
        failedAt: Instant,
        error: String,
        exception: Exception? = null,
    ): Outcome {
        val nextAttempts = delivery.attempts + 1
        val nextAttemptAt = failedAt.plus(retryDelayForAttempt(nextAttempts))
        repository.markFailed(delivery.lock(), RetryableDeliveryFailure(failedAt, nextAttemptAt, error, MAX_ATTEMPTS))
        val isTerminalFailure = nextAttempts >= MAX_ATTEMPTS
        if (isTerminalFailure) {
            logPermanentFailure(delivery, exception)
            return Outcome.FAILED
        }
        logger.warn(
            "Notification failed, queued for retry batchId={} deliveryId={} attempt={}",
            delivery.batchId,
            delivery.id,
            nextAttempts,
        )
        return Outcome.RETRIED
    }

    private fun ClaimedDelivery.lock() = DeliveryLock(id, lockedAt)

    private fun logPermanentFailure(
        delivery: ClaimedDelivery,
        exception: Exception?,
    ) {
        if (exception != null) {
            logger.error("Notification failed permanently batchId={} deliveryId={}", delivery.batchId, delivery.id, exception)
        } else {
            logger.error("Notification failed permanently batchId={} deliveryId={}", delivery.batchId, delivery.id)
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
        private const val MISSING_OUTCOME_ERROR = "Missing delivery outcome from provider"
        private val STALE_LOCK_TIMEOUT = Duration.ofMinutes(5)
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
        private val logger = LoggerFactory.getLogger(NotificationDeliveryWorker::class.java)
    }
}

data class DeliveryWorkerResult(
    val claimed: Int,
    val sent: Int,
    val retried: Int,
    val failed: Int,
)
