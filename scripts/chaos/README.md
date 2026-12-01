# Local fault exercises

Run the isolated service failure cases from the project root.

```sh
node --test tests/gateway.test.mjs tests/genai.test.mjs tests/clinical.test.mjs
```

The gateway tests drop a connection, delay a response beyond the timeout and return HTTP 503. They check the POST retry, the chat fallback and owner detail availability during a Visits outage. The clinical tests make the database unavailable during a health probe. The chat tests inject unavailable service and model responses. Each suite constructs and closes its own fixtures.
