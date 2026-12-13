## Listing intake wizard, phase 2: the listing assistant reads a pasted ad (2026-12-13)

- The submit wizard's details step takes a pasted informal ad (Arabic or English). The assistant suggests values for
  the existing listing fields and the phase 1 intake facts; each suggestion shows the words of the ad it came from
  and appears on the step that has the field. Nothing is filled until the lister confirms it, a confirmed value is
  saved through the ordinary autosave with the same checks as typing it, and the lister can't move on from a step
  while its suggestions are open (SPEC §7, §37.3, §37.3a).
- Never invents a value: the server drops a suggestion whose quoted words are not in the ad, whose field the
  listing's type doesn't have, or whose value fails the field's manual-entry Zod schema or the currency's decimals.
  Judgements (the 1–5 home-systems score, free-text notes, titles, descriptions) are not in the assistant's field
  catalog (SPEC §40.1).
- The review step lists the fields the assistant filled ("assistant filled" marks, `properties.assistant_filled`),
  shown only while each field still holds the confirmed value.
- Contact details are masked before the text goes to the LLM; only the masked text and the listing's property type,
  listing type and currency are sent. Small model (`claude-haiku-5-5` by default) with a cached system prompt and a
  structured output; refused or invalid output is dropped.
- Daily limit per lister and a monthly cost cap that switches the assistant off, both counted in the new
  `listing_assistant_runs` table (no text or values stored). A failed provider call doesn't count.
- Flag `LISTING_ASSISTANT` (on in development, off elsewhere) and off anyway without `LLM_API_KEY`; needs
  `LISTING_INTAKE`. `LLM_PROVIDER=mock` gives an offline rule-based stand-in in development only. With it off the
  wizard shows no assistant and the endpoint and save step act as absent. The manual-entry path is unchanged.
- New: `POST /api/v1/my/listings/:id/assistant/extract`, save step `assistant`, migration
  `20261214000100_listing_assistant`, dependency `@anthropic-ai/sdk` (server only).

### Known gaps
- Translation of titles and descriptions and cleaning contact details out of the lister's own text (the rest of
  §37.3) are not built; they stay with AI-3.
- The cost cap and limits are env settings until the 7f flag/settings registry; the back office doesn't show the
  marks or the assistant's usage yet.
- The real provider was tested with a stubbed client only (no API key in the cloud session).
