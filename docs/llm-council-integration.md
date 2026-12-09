# Optional LLM Council report revision

The Lightsail worker can use the Council to revise the final Markdown report for an eligible, approved email-intake assessment. It runs after the eight employees complete and before the worker validates the report and creates the customer DOCX. The generic Task Ledger workflow does not run this feature.

The Council is an editor, not a replacement for the specialists. It receives the completed report, proposes conservative edits, cross-reviews anonymous suggestions, and has a chair produce one revised Markdown draft. The draft must pass the existing deterministic report checks, including required sections, management-report fields, and observed employee statuses. If it fails validation or Council is unavailable, the original validated report remains in use. When a revision is applied, the original Markdown is preserved beside it with a pre-council filename; the DOCX is then built from the revised report.

## Configuration

The feature is off by default. Set these values in the private worker environment to enable it:

- **LLM_COUNCIL_ENABLED** = true
- **OPENROUTER_API_KEY** = your OpenRouter key
- **LLM_COUNCIL_MODELS** = two to four OpenRouter model IDs, comma-separated
- **LLM_COUNCIL_CHAIRMAN_MODEL** = an OpenRouter model ID

Keep the API key in the private Lightsail worker environment. Do not commit it or put it in dashboard frontend configuration.

Each report uses two calls per configured reviewer model (suggestions and anonymous peer review), plus one chair call: 5–9 model requests. The draft is limited to 30,000 characters; longer reports continue without Council revision. Requests have a 45-second timeout and bounded outputs. OpenRouter and selected model providers may charge for usage.

## Data and output

The full draft report is sent from Lightsail to OpenRouter and its selected providers when the feature is enabled. Email addresses and common formatted phone numbers are replaced with placeholders during review, then restored only if the chair preserves each placeholder exactly. Other business and customer information in the report is still shared externally.

The revision state is saved at **/app/agency/projects/<projectId>/working/llm-council-revision.json**. The original report is preserved as **final-agency-report.pre-council-<hash>.md** when a revision is applied. API keys and raw prompts are not written to worker logs.


## Observability

When enabled for an eligible email-intake assessment, the worker logs each Council phase without logging report text, prompts, or credentials. The worker appends the same lifecycle events to the Google Sheet tab **Council Activity**. Rows include the project/task IDs, timestamp, phase, status, reviewer label, model count, safe outcome code, and input/revised report SHA-256 fingerprints.

The authenticated Boss dashboard reads this activity tab and shows the latest 150 events, refreshing about every 30 seconds while the dashboard is open. The timeline covers independent reviews, peer reviews, chairman revision, report validation, whether the revision was applied, and customer report delivery status. Delivery remains separately recorded in **Email Delivery**. If the Google Sheet cannot accept an event, worker logs report that publication problem; report processing continues.
