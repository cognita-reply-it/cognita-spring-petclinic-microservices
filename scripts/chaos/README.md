# Isolated failure tests

The Node.js services exercise failure paths with deterministic fixtures. The tests run in process and use synthetic records. From the repository root, build the TypeScript services and run the tests.

```sh
npm run build
node --test test/observability.test.cjs test/genai.test.cjs
```

The observability tests send requests through Fastify and capture Zipkin exports locally. They check error status labels, parent and child trace IDs, and the fields recorded for each request. The GenAI tests simulate model and clinical service failures and verify the chat response seen by the user.
