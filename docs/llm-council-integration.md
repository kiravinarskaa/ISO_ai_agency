# Optional LLM Council review

The Lightsail worker can run an LLM Council review for eligible, approved email-intake projects before the employee workflow starts. The Council is advisory: it does not approve onboarding, change deterministic eligibility checks, or send customer email.

## Configuration

The feature is off by default. Set these values in the private worker environment to enable it:

- **LLM_COUNCIL_ENABLED** = true
- **OPENROUTER_API_KEY** = your OpenRouter key
- **LLM_COUNCIL_MODELS** = two to four OpenRouter model IDs, comma-separated
- **LLM_COUNCIL_CHAIRMAN_MODEL** = an OpenRouter model ID

Keep the API key in the private Lightsail worker environment. Do not commit it or put it in dashboard frontend configuration.

For each eligible project the Council makes two calls per configured reviewer model (independent opinion and anonymous peer review), plus one chair call. Each request has a bounded output size and 45-second timeout. OpenRouter and its selected model providers may charge for usage.

## Data and output

The Council receives a minimized brief containing the objective, scope, systems, locations, selected facts, missing-information fields, and a source-backed fact count. Sender identity, attachments, source paths, and email body are excluded; email addresses and phone numbers in selected text are redacted. The remaining business context is still customer information and is sent from Lightsail to OpenRouter and the selected providers when the feature is enabled.

The advisory result is saved privately at:

**/app/agency/projects/<projectId>/working/llm-council-review.json**

An unchanged brief reuses its existing successful review. Raw prompts, API responses, and API keys are not written to worker logs. If Council configuration or an API request fails, the worker logs a safe error code and continues with the existing deterministic workflow.
