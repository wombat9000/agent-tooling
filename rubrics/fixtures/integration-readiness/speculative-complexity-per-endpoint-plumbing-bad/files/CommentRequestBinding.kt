package com.acme.support.inbound.web

import com.fasterxml.jackson.annotation.JsonSetter
import com.fasterxml.jackson.annotation.Nulls
import org.springframework.context.annotation.Configuration
import org.springframework.core.MethodParameter
import org.springframework.http.HttpInputMessage
import org.springframework.http.MediaType
import org.springframework.http.converter.HttpMessageConverter
import org.springframework.http.converter.HttpMessageConverters
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter
import org.springframework.web.bind.annotation.ControllerAdvice
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter
import tools.jackson.core.JsonParser
import tools.jackson.core.JsonToken
import tools.jackson.core.StreamReadFeature
import tools.jackson.databind.DeserializationContext
import tools.jackson.databind.DeserializationFeature
import tools.jackson.databind.MapperFeature
import tools.jackson.databind.ValueDeserializer
import tools.jackson.databind.json.JsonMapper
import tools.jackson.databind.module.SimpleModule
import java.io.ByteArrayInputStream
import java.lang.reflect.Type

class CreateCaseCommentRequest {
    @JsonSetter(nulls = Nulls.FAIL)
    var message: String? = null
}

class InvalidCaseCommentException(message: String) : RuntimeException(message)

interface CaseCommentsController

@Configuration
class CaseCommentRequestBinding : WebMvcConfigurer {
    override fun configureMessageConverters(builder: HttpMessageConverters.ServerBuilder) {
        builder.configureMessageConvertersList { converters ->
            converters.filterIsInstance<JacksonJsonHttpMessageConverter>().forEach { converter ->
                converter.registerMappersForType(CreateCaseCommentRequest::class.java) {
                    it[MediaType.APPLICATION_JSON] = caseCommentMapper(converter.mapper)
                }
            }
        }
    }
}

internal fun caseCommentMapper(base: JsonMapper): JsonMapper =
    base
        .rebuild()
        .addModule(SimpleModule().addDeserializer(String::class.java, StrictCommentTextDeserializer()))
        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .disable(StreamReadFeature.INCLUDE_SOURCE_IN_LOCATION)
        .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .disable(DeserializationFeature.UNWRAP_SINGLE_VALUE_ARRAYS)
        .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
        .enable(MapperFeature.ALLOW_FINAL_FIELDS_AS_MUTATORS)
        .build()

/** Rejects non-string JSON scalars/containers while preserving raw text for domain trimming. */
private class StrictCommentTextDeserializer : ValueDeserializer<String?>() {
    override fun deserialize(
        parser: JsonParser,
        context: DeserializationContext,
    ): String? {
        if (!parser.hasToken(JsonToken.VALUE_STRING)) {
            return context.reportInputMismatch(String::class.java, "Expected a JSON string")
        }
        return parser.valueAsString
    }
}

@ControllerAdvice(assignableTypes = [CaseCommentsController::class])
class CaseCommentRequestLimit : RequestBodyAdviceAdapter() {
    override fun supports(
        parameter: MethodParameter,
        targetType: Type,
        converterType: Class<out HttpMessageConverter<*>>,
    ): Boolean = parameter.parameterType == CreateCaseCommentRequest::class.java

    override fun beforeBodyRead(
        input: HttpInputMessage,
        parameter: MethodParameter,
        targetType: Type,
        converterType: Class<out HttpMessageConverter<*>>,
    ): HttpInputMessage {
        val bytes = input.body.readNBytes(MAX_BODY_BYTES + 1)
        if (bytes.size > MAX_BODY_BYTES) {
            throw InvalidCaseCommentException("Comment body exceeds maximum allowed size")
        }
        return object : HttpInputMessage {
            override fun getHeaders() = input.headers

            override fun getBody() = ByteArrayInputStream(bytes)
        }
    }

    internal companion object {
        // Allows up to 2,000 multi-byte UTF-8 or JSON-escaped characters while bounding request memory.
        const val MAX_BODY_BYTES = 32 * 1024
    }
}
