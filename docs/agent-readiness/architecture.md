# Architecture

React renders the original hash routes for the welcome screen, owner search and forms, pet forms, visits and veterinarians. The chat transcript uses browser local storage. All clinical and chat calls use same-origin gateway paths. The [browser entry](../../web/main.jsx) owns navigation.

| Component | Contract |
| --- | --- |
| [Gateway](../../server/gateway.mjs) | Forwards `/api/customer`, `/api/visit`, `/api/vet` and `/api/genai` to their configured origins after stripping the first two segments. Joins owner pets to visits by ID. An unavailable Visits service leaves existing owner details available. POST requests have one retry on an upstream 503. |
| [Customers](../../server/clinical/customers.mjs) | `/owners` supports list and creation. `/owners/:id` supports lookup and update. Pet form endpoints live under `/owners/:id/pets`. `/petTypes` supplies allowed types. |
| [Visits](../../server/clinical/visits.mjs) | `/owners/:owner/pets/:pet/visits` accepts and lists visits. `/pets/visits?petId=1,2` returns an `items` array. |
| [Vets](../../server/clinical/vets.mjs) | `/vets` lists vets and specialties. The production list cache expires after its configured TTL. |
| [Chat](../../server/genai/app.mjs) | `/chatclient` accepts a raw string and returns text. Model tools list owners, create owners, add pets and search veterinarians. Requests use the existing clinical APIs. |
| [Admin](../../server/admin.mjs) | `/` shows health probes for configured DNS origins. `/instances` and `/instances/:id` expose the results as JSON. |

The [database adapters](../../server/data/database.mjs) connect to each service’s configured database. The MySQL reference schema defines a `visits.pet_id` foreign key to `pets.id`. HSQLDB fixtures use service-local tables and the pet ID in the Visits API links the records. The gateway uses service APIs for both layouts. Original SQL is kept under [data/clinical](../../data/clinical) for profile comparison and disposable tests.

The GenAI service loads a bundled, pre-embedded [vet index](../../data/genai/vectorstore.json). When the configured index path is missing it fetches the veterinarian catalogue and requests embeddings. Use a model with a vector dimension compatible with the loaded index. The React client uses the public gateway and requires no provider credentials.
