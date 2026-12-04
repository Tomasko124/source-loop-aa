---
title: "What is Retrieval-Augmented Generation (RAG)?"
description: "Learn about RAG, its benefits, and when to use it for accurate and contextually rich responses."
slug: "retrieval-augmented-generation"
tags: ["retrieval-augmented-generation", "large-language-models", "external-information", "contextual-responses", "ai-systems", "computational-resources"]
date: 2026-12-04
---

# What is Retrieval-Augmented Generation (RAG)?

## Introduction to Retrieval-Augmented Generation (RAG)

Retrieval-augmented generation (RAG) is a technique that enhances the responses of large language models (LLMs) by incorporating external information from various sources [S1]. Text documents describing the domain of interest are collected, and for each document or document section, a feature vector (known as an "embedding") is computed, typically using a deep learning network, and stored in a vector database along with a link to the document [S1]. These are then automatically added into the context window of the large language model, and the large language model proceeds to create a response to the prompt given this context [S1]. This technique was first proposed in 2020 and has since become a widely adopted approach in modern AI systems [S2].

## How RAG Works

> **Unverified claim:** For instance, when a user asks a question, RAG can retrieve relevant documents and use them to provide a more accurate and contextually rich answer. (Factual sentence has no citation.)

> **Unverified claim:** This mechanism is particularly useful in scenarios where the LLM needs to reference specific information that is not part of its training data. (The source quote discusses the general mechanism of tool use for LLMs to interact with external systems, applications, or data sources. It does not specifically mention scenarios where the LLM needs to reference specific information not part of its training data.)

This is usually done by encoding the query and the documents into vectors, then finding the documents with vectors most similar to the vector of the query [S3]. For instance, when a user asks a question, RAG can retrieve relevant documents and use them to provide a more accurate and contextually rich answer. This mechanism is particularly useful in scenarios where the LLM needs to reference specific information that is not part of its training data.

## Benefits of Using RAG

RAG enables large language models to retrieve and incorporate new information from external data sources, allowing them to use non-public, domain-specific or updated information that is not available in the LLM's original training data [S2].

RAG enhances the responses of large language models (LLMs) by incorporating external information from various sources, ensuring that the model has access to the most current, reliable facts [S2]. RAG ensures that the model has access to the most current, reliable facts, and that users have access to the model’s sources, ensuring that its claims can be checked for accuracy and ultimately trusted [S4]. Additionally, RAG reduces the chances that an LLM will leak sensitive data or ‘hallucinate’ incorrect or misleading information [S4].

## When to Use RAG

For instance, when Alice inquires about her maternity leave, a chatbot without RAG might provide an incorrect response, as it lacks the specific knowledge about local policies [S4]. RAG, however, allows the model to consult external sources, ensuring accurate and up-to-date information [S4]. In a more challenging scenario, Alice wants to know how many days of maternity leave she gets. A chatbot that does not use RAG responds cheerfully (and incorrectly): “Take as long as you want.” With RAG, the model can retrieve the correct information, ensuring that users have access to the model’s sources and can verify the accuracy of the information [S4].

## Practical Considerations

This method can enhance the quality of the output by providing more context, but it also requires more computational resources compared to traditional LLMs [S3].

Retrieval-augmented generation (RAG) is an approach that integrates LLMs with document retrieval systems, where the LLM generates an output based on both the query and context included from the retrieved documents [S3]. This method can provide more context and accuracy to the generated responses, but it also requires more computational resources compared to traditional LLMs [S3]. For instance, RAG involves retrieving relevant documents, encoding them into vectors, and then using the LLM to generate a response that incorporates this context [S3]. While RAG can enhance the quality of the output, it comes with the challenge of increased computational demands, making it less cost-effective in certain scenarios [S3].

## References

- [S1] Vector database - Wikipedia — https://en.wikipedia.org/wiki/Vector_database
- [S2] Retrieval-augmented generation - Wikipedia — https://en.wikipedia.org/wiki/Retrieval-augmented_generation
- [S3] Large language model - Wikipedia — https://en.wikipedia.org/wiki/Large_language_model
- [S4] What is retrieval-augmented generation (RAG)? - IBM Research — https://research.ibm.com/blog/retrieval-augmented-generation-RAG
