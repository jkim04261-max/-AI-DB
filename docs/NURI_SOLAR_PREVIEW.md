# Solar Mini 4.5 + Gemini — phase 1 Preview pilot

Base: unmerged NURI memory PR #209. Do not merge this pilot into production yet.

## Scope
- Allowlisted synthetic test accounts in Vercel Preview only.
- General text chat and retry use Solar Mini 4.5, with Gemini fallback for provider outages.
- Search, attachments, document extraction and any recalled/enabled memory stay on Gemini. Existing embedding/search/save code and schema are unchanged.
- Existing HTTP JSON response is preserved (the base branch does not implement token streaming). Provider label is stored and rendered.
- Each provider invocation uses the existing budget ledger; unknown Solar usage is conservatively recorded at the reserved cost. Actual input/output rates are estimated using undiscounted Solar rates ($0.10/$0.40 per million). Existing global budget is an estimate, not an exact provider bill.

## Preview setup (not performed by this PR)
1. Verify Preview points to the isolated test database, not production or copied live user data.
2. Create an Upstage API key in the official console. Add as Vercel Secret `UPSTAGE_API_KEY` only for this Preview branch; never commit or paste it into chat.
3. Create a new synthetic test account. Add branch-specific `NURI_SOLAR_PREVIEW_ENABLED=true`, `NURI_SOLAR_PREVIEW_USER_IDS=<test user's numeric ID>`, positive `AI_MONTHLY_BUDGET_USD`, and positive `AI_PER_CALL_RESERVE_USD` (e.g. 0.01). No production setting.
4. Redeploy Preview. Test plain chat, retry, search, attachments, memory ON and OFF, fallback with a simulated outage, and cost ledger. Inspect actual provider labels. Do not use real personal information.
5. Turn the flag off and redeploy to revert, or remove the allowlist.

## Next phases before launch
- Full CI, live provider and Preview regression, verify tenant isolation and deletion from #209.
- Add explicit notice/consent for Upstage processing before using memory or real customer input with Solar; review actual contracts and privacy obligations.
- Add streaming only as a separate API/UI protocol change with cancellation and no fallback after emitted tokens.
- Move quiz/summary/character generation only after structured output and safety regression tests. No model fine-tuning in this PR.
- Do not promote until explicit review and production approval.

Official API: https://console.upstage.ai/api/chat ; https://console.upstage.ai/docs/models/solar-mini-4-5
