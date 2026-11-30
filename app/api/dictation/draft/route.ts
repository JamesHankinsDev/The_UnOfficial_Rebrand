import { NextResponse, type NextRequest } from 'next/server'
import { verifyCallerUid } from '@/lib/api-auth'
import { getAdminDb } from '@/lib/firebase-admin'
import { draftFromDictation, MAX_TRANSCRIPT_CHARS } from '@/lib/generators/dictationDraft'

export const runtime = 'nodejs'
export const maxDuration = 120

const WRITER_ROLES = new Set(['writer', 'admin', 'owner'])

/** Turns a dictated transcript into an article draft. Writers only. */
export async function POST(request: NextRequest) {
  let uid: string
  try {
    uid = await verifyCallerUid(request)
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userSnap = await getAdminDb().collection('users').doc(uid).get()
  if (!WRITER_ROLES.has(String(userSnap.get('role') ?? ''))) {
    return NextResponse.json({ error: 'Writers only' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const transcript = typeof body?.transcript === 'string' ? body.transcript.trim() : ''
  if (transcript.split(/\s+/).filter(Boolean).length < 20) {
    return NextResponse.json({ error: 'Dictate a little more first (at least 20 words).' }, { status: 400 })
  }
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    return NextResponse.json(
      { error: `Transcript is too long (${transcript.length.toLocaleString()} characters; max ${MAX_TRANSCRIPT_CHARS.toLocaleString()}).` },
      { status: 400 },
    )
  }

  try {
    const draft = await draftFromDictation({
      transcript,
      series: typeof body?.series === 'string' ? body.series : null,
      workingTitle: typeof body?.title === 'string' ? body.title.slice(0, 200) : null,
      notes: typeof body?.notes === 'string' ? body.notes.slice(0, 1000) : null,
    })
    return NextResponse.json(draft)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[dictation/draft] failed:', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
