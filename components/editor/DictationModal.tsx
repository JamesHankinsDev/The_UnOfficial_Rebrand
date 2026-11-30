'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import toast from 'react-hot-toast'

// Minimal Web Speech API types (not in TypeScript's DOM lib).
interface SpeechAlternative { transcript: string }
interface SpeechResult { isFinal: boolean; 0: SpeechAlternative }
interface SpeechResultEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface SpeechErrorEvent { error: string }
interface SpeechRecognizer {
  continuous: boolean
  interimResults: boolean
  lang: string
  start(): void
  stop(): void
  onresult: ((e: SpeechResultEvent) => void) | null
  onerror: ((e: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
}
type SpeechRecognizerCtor = new () => SpeechRecognizer

function getRecognizerCtor(): SpeechRecognizerCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognizerCtor
    webkitSpeechRecognition?: SpeechRecognizerCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export interface DictationDraftResult {
  title: string
  html: string
  tweet: string
}

interface DictationModalProps {
  open: boolean
  onClose: () => void
  /** Current editor state, used as drafting context. */
  title: string
  series: string
  hasContent: boolean
  getToken: () => Promise<string | null>
  onApplyDraft: (draft: DictationDraftResult, mode: 'replace' | 'append') => void
  onInsertTranscript: (text: string, mode: 'replace' | 'append') => void
}

const MIN_WORDS = 20

export function DictationModal({
  open,
  onClose,
  title,
  series,
  hasContent,
  getToken,
  onApplyDraft,
  onInsertTranscript,
}: DictationModalProps) {
  const [supported] = useState(() => getRecognizerCtor() != null)
  const [listening, setListening] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [notes, setNotes] = useState('')
  const [drafting, setDrafting] = useState(false)
  const [draft, setDraft] = useState<DictationDraftResult | null>(null)

  const recognizerRef = useRef<SpeechRecognizer | null>(null)
  // Chrome ends recognition after a pause; restart while the writer still wants to dictate.
  const wantListeningRef = useRef(false)

  useEffect(() => {
    if (!listening) return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [listening])

  // Stop the mic when the modal closes or unmounts.
  useEffect(() => {
    if (open) return
    wantListeningRef.current = false
    recognizerRef.current?.stop()
  }, [open])
  useEffect(() => () => {
    wantListeningRef.current = false
    recognizerRef.current?.stop()
  }, [])

  function start() {
    const Ctor = getRecognizerCtor()
    if (!Ctor) return
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.onresult = (e) => {
      let finalText = ''
      let interimText = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += r[0].transcript
        else interimText += r[0].transcript
      }
      if (finalText.trim()) {
        setTranscript((t) => (t ? `${t.trimEnd()} ` : '') + finalText.trim())
      }
      setInterim(interimText)
    }
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      wantListeningRef.current = false
      setListening(false)
      toast.error(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone access was blocked. Allow it in your browser and try again.'
          : `Dictation stopped (${e.error}).`,
      )
    }
    rec.onend = () => {
      setInterim('')
      if (wantListeningRef.current) {
        try {
          rec.start()
          return
        } catch {
          /* fall through to stopped state */
        }
      }
      setListening(false)
    }
    recognizerRef.current = rec
    wantListeningRef.current = true
    try {
      rec.start()
      setListening(true)
    } catch {
      wantListeningRef.current = false
      toast.error('Could not start dictation.')
    }
  }

  function stop() {
    wantListeningRef.current = false
    recognizerRef.current?.stop()
    setListening(false)
  }

  async function handleDraft() {
    if (listening) stop()
    setDrafting(true)
    setDraft(null)
    try {
      const token = await getToken()
      if (!token) throw new Error('Sign in again to use dictation drafts.')
      const res = await fetch('/api/dictation/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ transcript, title, series, notes }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`)
      setDraft(body as DictationDraftResult)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Drafting failed.')
    } finally {
      setDrafting(false)
    }
  }

  function apply(mode: 'replace' | 'append') {
    if (!draft) return
    onApplyDraft(draft, mode)
    reset()
    onClose()
  }

  function insertRaw(mode: 'replace' | 'append') {
    if (listening) stop()
    onInsertTranscript(transcript, mode)
    reset()
    onClose()
  }

  function reset() {
    setTranscript('')
    setInterim('')
    setSeconds(0)
    setNotes('')
    setDraft(null)
  }

  const words = transcript.split(/\s+/).filter(Boolean).length
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <Modal open={open} onClose={onClose} title="Dictate a Draft" size="lg">
      {!supported ? (
        <p className="font-mono text-sm text-[#8a8a94] py-4">
          This browser doesn&apos;t support speech recognition. Use Chrome, Edge, or Safari to dictate.
        </p>
      ) : draft ? (
        <div className="flex flex-col gap-4">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-widest text-[#5a5a64] mb-1">Title</div>
            <div className="font-mono font-bold text-lg text-[#e8e6e3]">{draft.title}</div>
          </div>
          <div
            className="prose prose-invert prose-sm max-w-none max-h-[45vh] overflow-y-auto border border-[#1e1e2a] rounded-lg p-4 bg-[#0a0a0f]"
            // Server-sanitized to p/h2/h3/lists/blockquote/strong/em with no attributes.
            dangerouslySetInnerHTML={{ __html: draft.html }}
          />
          <p className="text-xs font-mono text-[#5a5a64]">
            Check anything marked [verify]. The title and tweet only fill in if those fields are empty.
          </p>
          <div className="flex flex-wrap gap-2 justify-end">
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Back to transcript
            </Button>
            {hasContent && (
              <Button variant="secondary" size="sm" onClick={() => apply('append')}>
                Add below current text
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={() => apply('replace')}>
              {hasContent ? 'Replace current text' : 'Use this draft'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Button variant={listening ? 'secondary' : 'primary'} size="sm" onClick={listening ? stop : start}>
              {listening ? 'Pause' : transcript ? 'Resume' : 'Start dictating'}
            </Button>
            <span className="font-mono text-xs text-[#5a5a64] flex items-center gap-2">
              {listening && <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />}
              {clock} · {words.toLocaleString()} words
            </span>
            {transcript && !listening && (
              <button
                onClick={reset}
                className="ml-auto font-mono text-xs text-[#5a5a64] hover:text-[#e8e6e3] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div>
            <textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Talk it through. Your words appear here, and you can fix anything before drafting."
              className="w-full min-h-[220px] bg-[#0a0a0f] border border-[#1e1e2a] rounded-lg p-3 text-sm text-[#e8e6e3] placeholder:text-[#3a3a44] focus:outline-none focus:border-[#fbbf24]/30 resize-y"
            />
            {interim && <p className="mt-1 text-sm italic text-[#5a5a64]">{interim}</p>}
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes for the draft (angle, length, tone)"
            className="w-full bg-[#0a0a0f] border border-[#1e1e2a] rounded-lg px-3 py-2 text-sm text-[#e8e6e3] placeholder:text-[#3a3a44] focus:outline-none focus:border-[#fbbf24]/30"
          />

          <div className="flex flex-wrap gap-2 justify-end">
            <Button
              variant="ghost"
              size="sm"
              disabled={!transcript.trim()}
              onClick={() => insertRaw(hasContent ? 'append' : 'replace')}
            >
              Insert raw transcript
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={drafting}
              disabled={words < MIN_WORDS || drafting}
              onClick={handleDraft}
              title={words < MIN_WORDS ? `Dictate at least ${MIN_WORDS} words first` : undefined}
            >
              Draft with Claude
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
