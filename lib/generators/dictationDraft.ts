import Anthropic from '@anthropic-ai/sdk'

const MODEL = 'claude-opus-5-5'

/** Longest transcript we'll send (~1 hour of speech). */
export const MAX_TRANSCRIPT_CHARS = 60_000

export interface DictationDraft {
  title: string
  html: string
  tweet: string
}

const SERIES_GUIDANCE: Record<string, string> = {
  'value-meal':
    'Value Meal: contract value analysis — who is underpaid or overpaid relative to production. One clear argument, data-forward.',
  'trajectory-twins':
    'Trajectory Twins: compares player development arcs — who this player is turning into, and who did it before them.',
  'picks-pops-rolls':
    'Picks, Pops & Rolls: three forward-looking calls — a Pick to back, a Pop to watch, a Roll (likely disappointment).',
}

const SYSTEM_PROMPT = `You are an editor for The UnOfficial, an independent NBA analysis site with a smart, irreverent voice.

A writer has dictated their thoughts out loud. The transcript is raw speech-to-text: run-on sentences, filler words, false starts, repeated points, and misheard names are normal. Turn it into a clean first draft of an article that the writer will then edit.

- Keep the writer's ideas, arguments, opinions, and voice. Do not add claims, stats, or quotes they didn't say. If a number or name looks misheard, keep your best reading and mark it with [verify].
- Organize it: a strong opening paragraph, logical sections with short subheadings where the piece is long enough to need them, and a closing thought.
- Cut filler and repetition. Fix player and team names that are obviously mis-transcribed.
- Match length to the material: don't pad a short dictation into a long article.

Output format for the "html" field: only these tags — <p>, <h2>, <h3>, <ul>, <ol>, <li>, <blockquote>, <strong>, <em>. No attributes, no other markup.`

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A punchy headline for the article.' },
    html: { type: 'string', description: 'The article body as HTML using only the allowed tags.' },
    tweet: { type: 'string', description: 'A promotional tweet for the article, at most 240 characters.' },
  },
  required: ['title', 'html', 'tweet'],
  additionalProperties: false,
} as const

const ALLOWED_TAGS = new Set(['p', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote', 'strong', 'em', 'br'])

/** Keep only the allowed tags, with no attributes. Everything else is unwrapped to its text. */
export function sanitizeDraftHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-zA-Z0-9]+)[^>]*>/g, (tag, name: string) => {
      const n = name.toLowerCase()
      if (!ALLOWED_TAGS.has(n)) return ''
      return tag.startsWith('</') ? `</${n}>` : `<${n}>`
    })
    .trim()
}

export async function draftFromDictation(opts: {
  transcript: string
  series?: string | null
  workingTitle?: string | null
  notes?: string | null
}): Promise<DictationDraft> {
  const client = new Anthropic()

  const context = [
    opts.series && SERIES_GUIDANCE[opts.series] ? `Series: ${SERIES_GUIDANCE[opts.series]}` : null,
    opts.workingTitle ? `Working title: ${opts.workingTitle}` : null,
    opts.notes ? `Writer's notes for this draft: ${opts.notes}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  // `fallbacks` routes a policy refusal to another model server-side. The
  // installed SDK's types predate the parameter, so it's passed through untyped.
  const params = {
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema: OUTPUT_SCHEMA },
    },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `${context ? `${context}\n\n` : ''}<transcript>\n${opts.transcript}\n</transcript>`,
      },
    ],
  } as unknown as Anthropic.Beta.Messages.MessageCreateParamsStreaming

  const message = await client.beta.messages.stream(params).finalMessage()

  if (message.stop_reason === 'refusal') {
    throw new Error('The draft request was declined. Try editing the transcript and drafting again.')
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('The draft was too long to finish. Try a shorter dictation.')
  }

  const text = message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
  let parsed: Partial<DictationDraft>
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Claude returned a draft in an unexpected format. Try again.')
  }

  const html = sanitizeDraftHtml(String(parsed.html ?? ''))
  if (!html) throw new Error('Claude returned an empty draft.')
  return {
    title: String(parsed.title ?? '').trim(),
    html,
    tweet: String(parsed.tweet ?? '').trim().slice(0, 240),
  }
}
