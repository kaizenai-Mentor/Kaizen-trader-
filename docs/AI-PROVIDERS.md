# AI provider continuity and alerts

KAIZEN tries configured providers in order: Anthropic Claude, Google Gemini, then OpenRouter. Every new request starts at the top of the list. Failover is triggered by a failed request, not by monitoring credit balances. Failures can also be caused by rate limits, network problems, invalid keys, model availability, or provider outages. Each attempt can incur charges according to provider terms.

Session reviews stream as the provider writes. If a stream fails or ends without a completion signal, the failed response and its extraction tail are discarded, the next configured provider starts immediately, and the browser erases the visible partial response before displaying the replacement. Reduced-motion settings skip the animation. Only the successful provider's response is saved. If no provider succeeds, the saved session review is explicitly labeled as a limited automated response; it is not a full AI review. KAIZEN AI chat also resets a failed partial stream before displaying the next provider. If all providers fail, chat says a personalized response is unavailable rather than presenting a generic coaching reply as AI output.

## Owner warning setup

In Render service environment settings, set `AI_ALERT_EMAIL` to the owner's alert inbox, `RESEND_API_KEY` to a valid Resend API key, and `RESEND_FROM` to an address that Resend allows the account to send from. Save and redeploy if required by Render. Use the corresponding settings in local `.env` for Termux. Do not commit or share API keys. Without these settings, failures appear only in server logs.

On an AI provider request failure, the application logs the provider and a coarse error category and attempts to email the owner without including prompts, responses, API keys, or account details. The email is best effort: delivery is not guaranteed. Sending is throttled to once per provider per hour **per server process**; restarts or multiple instances can result in additional alerts. A failed email can be retried on a later provider failure. Alerts are reactive and do not detect low credit before a request fails. Use the providers' own billing dashboards and alerts to monitor balances and spending.

## Text filtering before AI requests

KAIZEN automatically applies best-effort text filtering locally before shared LLM requests and the older direct Anthropic journal request. It omits the profile username from prompts and masks examples such as email addresses, some names and phone numbers, labelled account numbers and credentials, certain card numbers and wallet addresses. Known usernames are also filtered in the text when sufficiently distinctive. Some data can still pass through, and ordinary content may occasionally be masked; this is not anonymisation or a guarantee against disclosure. Trading context remains in the request, which can itself be sensitive or identifying. Image bytes are not inspected or filtered. The source journal and conversation are not changed by filtering. The filter cannot make use of a provider compliant by itself.

For recognized non-credential details, a request-specific random placeholder and in-memory map allow KAIZEN to restore the detail locally if the model returns that exact placeholder. The map is not sent to the provider or deliberately stored. Restored responses may be saved in the journal or chat, so they can contain those details. Detected passwords, recovery phrases, API keys and payment card numbers are permanently masked rather than deliberately restored. Missing, altered or invented placeholders cannot reliably be restored; providers may choose not to repeat them. Each provider retry uses the same request map but restores only that attempt's response. Streaming buffers partial placeholders and discards unfinished output on session review failover.

To inspect the mechanism safely, run `node scripts/test-ai-privacy.js`. It uses only fixed fictional data and a fake local provider; it does not contact a real AI service or inspect production traffic. It displays the redacted request and restored response, but does not prove that all sensitive information will be detected.

## Privacy and deployment checks

Confirm the live Gemini billing tier and the OpenRouter model, billing and privacy settings before using them for real trader information. OpenRouter routes to another model provider; its data policies depend on the selected model, endpoint and account settings. Google's unpaid Gemini terms warn against submitting personal, sensitive or confidential information. Verify applicable terms and update the privacy notice, including any fallbacks, before relying on these services. Do not assume a fallback has the same quality, privacy settings, availability or charges as Claude.

## Deferred feature: image transcription and analysis

Owner decision: plan only, not implemented. Wait for the owner to top up the providers and give explicit approval before building. The earlier concept is to let traders submit setup images for an editable draft and confirmation, and separately review session charts alongside confirmed rules and session notes. Include clear notice of actual recipients and image handling, allow removing each chosen image, and avoid overstating what the image shows. Existing session review does not send stored session screenshots to the AI. Existing KAIZEN AI chat can send a newly attached image to a configured provider; this deferred work does not enable or change that existing behavior.

## Diagnosing a provider outage

The OpenRouter default is `google/gemini-3.1-flash-lite` instead of the retired `google/gemini-2.5-flash` route. This is a paid model and availability, quality, billing and privacy settings can change. An `OPENROUTER_MODEL` value in Render overrides the application default: the owner must update or remove any old explicit override after confirming the new model's terms and costs. This change has not been tested with production keys. A default or model name alone does not guarantee access.

The logs report a coarse HTTP status and, for a small set of recognized messages, a fixed safe category such as reported credit shortage, usage limit, or model unavailable. They do not intentionally print full provider error bodies from KAIZEN AI chat. HTTP 400 or 404 alone does not establish the cause. Check the provider dashboard, the configured model names, billing and any spending limits. Do not paste keys or OAuth callback codes into chat or logs. Existing older log entries may already contain provider error bodies.

## Test each provider from Termux or a laptop

With Node.js and the project dependencies installed, configure the local `.env` privately, then run `node scripts/diagnose-ai-providers.js`. It sends a short fictional test message to each provider separately, prints only success or sanitized status/category, does not use the database, and does not send owner alert emails. Each attempted call may incur charges. To test only one service, use `--provider anthropic`, `--provider gemini`, or `--provider openrouter`. Exit status 1 means at least one selected provider failed or was not configured; 2 means an invalid option. This checks non-streaming only, not the production deployment, image support, prompt quality, or streaming. The local keys, models and billing can differ from Render; a local success does not prove the Render service works. Never paste keys into chat.

The direct Gemini default is `gemini-3.1-flash-lite` and the OpenRouter default is `google/gemini-3.1-flash-lite`. The exact names, availability, access, charges and terms should be checked in the corresponding provider's current catalog. An explicit `GEMINI_MODEL` or `OPENROUTER_MODEL` on Render takes precedence over these defaults. In particular, leaving the old model names set will leave Render using them. Changing environment values may trigger a deployment; use Render's chosen save/deploy action deliberately, and keep the existing keys private.

### Chat response timing

KAIZEN AI chat streams new and existing conversations. For chat streams, each configured provider has up to 30 seconds to produce its first text; keepalive messages do not extend that limit. If it times out or fails, the next provider is tried in the usual order. Three slow providers can therefore take roughly 90 seconds before an unavailable message, in addition to context loading. After text starts, the existing 120-second network idle timeout still applies. This is not a guarantee that any provider is available or that the first reply will be fast.
