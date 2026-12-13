import { useEffect, useMemo, useRef } from 'react'
import type { Workout } from '../model/types'
import { compile, formatTime, type Segment } from '../model/compile'
import { saveActiveSession, clearActiveSession } from '../model/storage'
import { useSession, type SessionRestore } from '../engine/useSession'
import { useWakeLock } from '../engine/wakeLock'
import { runShareCode } from '../model/share'
import { sessionProperties, track } from '../model/usage'
import { ShareQr } from './ShareQr'
import { VoiceToggle } from './VoiceToggle'

interface Props {
  workout: Workout
  /** Present when reopening a session that survived a page reload. */
  restore?: SessionRestore
  onExit: () => void
  /** System-back hook (see App): return true to swallow the back press. */
  backRef: { current: (() => boolean) | null }
}

const PHASE_CLASS: Record<Segment['type'], string> = {
  prep: 'run-prep',
  work: 'run-work',
  rest: 'run-rest',
  setRest: 'run-rest',
}

function nextUpText(seg: Segment, next: Segment | undefined): string {
  if (!next) return 'Finish'
  const changesBlock = next.blockLabel !== seg.blockLabel
  const changesSet = next.setLabel !== seg.setLabel
  const prefix = changesBlock ? `${next.blockLabel} — ` : changesSet ? `${next.setLabel} — ` : ''
  return `${prefix}${next.label} ${formatTime(next.duration)}`
}

export function RunScreen({ workout, restore, onExit, backRef }: Props) {
  const segments = useMemo(() => compile(workout), [workout])
  // Memoized because this screen re-renders on every tick and the code is
  // derived from a content fingerprint.
  const shareCode = useMemo(() => runShareCode(workout), [workout])
  const [snap, controls, audioBlocked] = useSession(segments, {
    restore,
    onPersist: (s) => {
      if (s) saveActiveSession({ workout, startedAt: s.startedAt, pausedAt: s.pausedAt })
      else clearActiveSession()
    },
  })
  useWakeLock(snap.status !== 'done')

  // Count the session as finished once, when it reaches the done screen. The
  // ref also keeps a remount from counting it again; "Go again" makes it
  // running once more, which re-arms it for the next finish.
  const finishCounted = useRef(snap.status === 'done')
  useEffect(() => {
    if (snap.status !== 'done') finishCounted.current = false
    else if (!finishCounted.current) {
      finishCounted.current = true
      track('session_finished', sessionProperties(workout))
    }
  }, [snap.status, workout])

  // First system-back pauses the clock; once paused (or done) the press
  // falls through to App, which ends the session.
  useEffect(() => {
    backRef.current = () => {
      if (snap.status !== 'running') return false
      controls.pause()
      return true
    }
    return () => {
      backRef.current = null
    }
  })

  const exit = () => {
    clearActiveSession()
    onExit()
  }

  const seg = segments[snap.index]

  if (!seg || snap.status === 'done') {
    const total = segments.reduce((sum, s) => sum + s.duration, 0)
    return (
      <div className="run run-done">
        <div className="done-center">
          <h1>Done</h1>
          <p>
            {workout.name} · {formatTime(total)}
          </p>
          {shareCode && (
            // The best-attention moment in the app: the workout is over, nobody
            // is watching the clock any more, and this is when a class can take
            // the session home. The code leads and the QR follows, because a
            // code is readable across the room and a QR has to be walked up to.
            <div className="done-share">
              <ShareQr url={`${location.origin}/c/${shareCode}`} />
              <div className="done-share-text">
                <span className="done-share-label">Take it home</span>
                <span className="done-share-code">{shareCode}</span>
                <span className="done-share-hint">Scan, or enter the code</span>
              </div>
            </div>
          )}
        </div>
        <div className="overlay" style={{ position: 'relative', background: 'none', flex: 'none', paddingBottom: 40 }}>
          <button
            className="btn"
            onClick={() => {
              // Another session, unlike Restart on the pause screen, which
              // starts the same unfinished one over.
              track('session_started', sessionProperties(workout))
              controls.restart()
            }}
          >
            Go again
          </button>
          <button className="btn btn-ghost" onClick={exit}>
            Back to workouts
          </button>
        </div>
      </div>
    )
  }

  const next = segments[snap.index + 1]
  const showRounds = seg.roundsTotal > 1
  const plateCount = showRounds ? seg.roundsTotal : seg.intervalsTotal
  const currentPlate = showRounds ? seg.round : seg.intervalIndex + 1
  const singleBlock = workout.blocks.length === 1

  return (
    <div
      className={`run ${PHASE_CLASS[seg.type]}${snap.countdownActive ? ' countdown' : ''}`}
      onClick={() => {
        if (snap.status === 'running') controls.pause()
      }}
    >
      <div className="run-fill" style={{ height: `${snap.progress * 100}%` }} />

      {import.meta.env.DEV && (
        <button
          aria-label="Dev: jump to next sound"
          style={{
            position: 'absolute',
            top: 56,
            right: 12,
            zIndex: 5,
            padding: '4px 10px',
            font: '600 11px/1.4 monospace',
            color: '#fff',
            background: 'rgba(0,0,0,0.4)',
            border: '1px dashed rgba(255,255,255,0.5)',
            borderRadius: 6,
            cursor: 'pointer',
          }}
          onClick={(e) => {
            e.stopPropagation()
            controls.devJump()
          }}
        >
          ⏭ sound
        </button>
      )}

      <div className="run-top">
        <span className="where">
          {!singleBlock && `${seg.blockLabel} · `}
          {seg.setLabel}
          {showRounds && ` · Rd ${seg.round}/${seg.roundsTotal}`}
        </span>
        {shareCode && (
          // Quiet on purpose: the class is here for the number, and anyone who
          // wants to take the workout home can find this without being sold it.
          <span className="run-code" aria-label={`Share code ${shareCode}`}>
            {shareCode}
          </span>
        )}
      </div>

      <div className="run-label">{seg.label}</div>

      <div className="run-time">{formatTime(Math.ceil(snap.remaining))}</div>

      {plateCount > 1 && plateCount <= 20 && (
        <div className="run-plates">
          <span className="axle" />
          {Array.from({ length: plateCount }, (_, i) => (
            <i
              key={i}
              className={i < currentPlate - 1 ? 'on' : i === currentPlate - 1 ? 'now' : ''}
            />
          ))}
          <span className="axle" />
        </div>
      )}

      <div className="run-next">
        <span>Next</span>
        <span className="next-text">{nextUpText(seg, next)}</span>
        <button
          className="run-skip"
          aria-label="Skip to next interval"
          onClick={(e) => {
            e.stopPropagation()
            controls.skip()
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 4l10 8-10 8V4zm12 0h3v16h-3z" fill="currentColor" />
          </svg>
        </button>
      </div>

      {audioBlocked && snap.status === 'running' && (
        // The tap itself does the unlocking (useSession's window pointerdown
        // listener runs before this click); stopping propagation just keeps
        // it from also pausing the clock.
        <div className="overlay" onClick={(e) => e.stopPropagation()}>
          <h2>Beeps muted</h2>
          <p className="overlay-note">
            The system cut the timer&rsquo;s audio when another app took over the sound.
          </p>
          <button className="btn btn-primary">Tap to unmute</button>
        </div>
      )}

      {snap.status === 'paused' && (
        <div className="overlay" onClick={(e) => e.stopPropagation()}>
          <h2>Paused</h2>
          <button className="btn btn-primary" onClick={controls.resume}>
            Resume
          </button>
          <button className="btn" onClick={controls.restart}>
            Restart
          </button>
          <button className="btn btn-ghost" onClick={exit}>
            End workout
          </button>
          <VoiceToggle />
        </div>
      )}
    </div>
  )
}
