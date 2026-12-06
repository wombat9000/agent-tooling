package com.acme.webhooks.inbound

import org.springframework.core.MethodParameter
import org.springframework.http.HttpInputMessage
import org.springframework.http.converter.HttpMessageConverter
import org.springframework.web.bind.annotation.ControllerAdvice
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter
import java.io.ByteArrayInputStream
import java.lang.reflect.Type
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

@Target(AnnotationTarget.CLASS, AnnotationTarget.FUNCTION)
@Retention(AnnotationRetention.RUNTIME)
annotation class SignedWebhook

class InvalidWebhookSignatureException : RuntimeException("Invalid webhook signature")

@ControllerAdvice
class WebhookSignatureAdvice(
    private val signingSecret: ByteArray,
) : RequestBodyAdviceAdapter() {
    override fun supports(
        parameter: MethodParameter,
        targetType: Type,
        converterType: Class<out HttpMessageConverter<*>>,
    ): Boolean =
        parameter.hasMethodAnnotation(SignedWebhook::class.java) ||
            parameter.containingClass.isAnnotationPresent(SignedWebhook::class.java)

    override fun beforeBodyRead(
        inputMessage: HttpInputMessage,
        parameter: MethodParameter,
        targetType: Type,
        converterType: Class<out HttpMessageConverter<*>>,
    ): HttpInputMessage {
        val rawBody = inputMessage.body.readAllBytes()
        val providedHeader = inputMessage.headers.getFirst(SIGNATURE_HEADER)
        if (!hasValidSignature(rawBody, providedHeader)) {
            throw InvalidWebhookSignatureException()
        }
        return object : HttpInputMessage {
            override fun getHeaders() = inputMessage.headers

            override fun getBody() = ByteArrayInputStream(rawBody)
        }
    }

    private fun hasValidSignature(rawBody: ByteArray, signatureHeader: String?): Boolean {
        val provided = signatureHeader?.removePrefix("sha256=")?.takeIf { it.isNotBlank() } ?: return false
        val mac = Mac.getInstance(HMAC_ALGORITHM).apply {
            init(SecretKeySpec(signingSecret, HMAC_ALGORITHM))
        }
        val expected = mac.doFinal(rawBody).joinToString("") { "%02x".format(it) }
        return MessageDigest.isEqual(expected.toByteArray(), provided.toByteArray())
    }

    private companion object {
        const val SIGNATURE_HEADER = "X-Webhook-Signature"
        const val HMAC_ALGORITHM = "HmacSHA256"
    }
}
