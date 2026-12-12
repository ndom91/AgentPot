import {
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { type FieldCell, type GridRect, layoutField, PITCH } from '../lib/field'
import { GridField, type Wander } from './GridField'

export type PublicInfo = { listener: string | null; loopback: boolean; version: string }

type Props = {
  children: ReactNode
  info: PublicInfo
  /** Roughly where the form panel's top sits, as a fraction of the viewport height, before snapping. */
  top: number
  label: string
}

const FORM_COLS = 10
// Keep in sync with the breakpoints in styles.css.
const PHONE_QUERY = '(max-width: 767px)'
const DECOR_QUERY = '(min-width: 1100px) and (min-height: 720px)'

type Field = { cells: FieldCell[]; wander?: Wander }

function measureField(page: HTMLElement, card: HTMLElement, body: HTMLElement): Field {
  const phone = window.matchMedia(PHONE_QUERY).matches
  const width = page.clientWidth
  const height = window.innerHeight
  const cols = Math.floor(width / PITCH)
  const rows = Math.floor(height / PITCH)

  if (phone) {
    card.style.height = ''
    const lit = { col: Math.max(1, cols - 2), row: 3 }
    const panels: GridRect[] = [
      { col: 0, row: 0, cols: 5, rows: 2 },
      { col: 0, row: 6, cols, rows: Number.POSITIVE_INFINITY },
    ]
    return {
      cells: layoutField({ cols, rows, lit, trailLength: 7, visitorCount: 4, visitorRows: 6, panels }),
      wander: { cols, rows: 6, panels },
    }
  }

  // Grow the panel to whole rows so its bottom edge also lands on a grid line.
  const styles = window.getComputedStyle(card)
  const chrome =
    Number.parseFloat(styles.paddingTop) +
    Number.parseFloat(styles.paddingBottom) +
    Number.parseFloat(styles.borderTopWidth) +
    Number.parseFloat(styles.borderBottomWidth)
  card.style.height = `${Math.ceil((body.offsetHeight + chrome) / PITCH) * PITCH}px`

  const form: GridRect = {
    col: Math.round(card.offsetLeft / PITCH),
    row: Math.round(card.offsetTop / PITCH),
    cols: FORM_COLS,
    rows: Math.round(card.offsetHeight / PITCH),
  }
  // The card keeps one clear cell around it (see .auth-card's box-shadow), so nothing is drawn there.
  const clear: GridRect = { col: form.col - 1, row: form.row - 1, cols: form.cols + 2, rows: form.rows + 2 }
  const panels: GridRect[] = [{ col: 1, row: 1, cols: 5, rows: 1 }, clear]
  if (window.matchMedia(DECOR_QUERY).matches) {
    panels.push({ col: 1, row: rows - 5, cols: Math.min(12, form.col - 1), rows: 4 })
    panels.push({ col: cols - 5, row: rows - 2, cols: 4, rows: 1 })
  }
  return {
    cells: layoutField({
      cols,
      rows,
      lit: { col: form.col - 2, row: form.row + 2 },
      trailLength: form.col - 2,
      visitorCount: 7,
      panels,
    }),
    wander: { cols, rows, panels },
  }
}

export function AuthLayout({ children, info, top, label }: Props) {
  const page = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [field, setField] = useState<Field>({ cells: [] })

  useLayoutEffect(() => {
    const update = () => {
      if (page.current && card.current && body.current) {
        setField(measureField(page.current, card.current, body.current))
      }
    }
    update()
    const observer = new ResizeObserver(update)
    if (body.current) observer.observe(body.current)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])

  return (
    <div className="auth-page" ref={page} style={{ '--form-top': `${top * 100}vh` } as CSSProperties}>
      <GridField className="auth-field" cells={field.cells} wander={field.wander} />
      <div className="auth-panel auth-brand">
        <img src="/logo-mark.svg" width="20" height="20" alt="" />
        <span>AgentPot</span>
      </div>
      <section className="auth-panel auth-statement" aria-label="About AgentPot">
        <p className="auth-statement-lead">
          <span>Decoys for AI agents.</span> <span>And a record of what they did.</span>
        </p>
        {info.listener && (
          <p className="auth-statement-meta">
            Operator listener {info.listener}
            {info.loopback && ' · loopback only'}
          </p>
        )}
      </section>
      <p className="auth-panel auth-version">AgentPot {info.version}</p>
      <main className="auth-card" ref={card} aria-label={label}>
        <div className="auth-card-body" ref={body}>
          {children}
        </div>
      </main>
    </div>
  )
}

type PasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  id: string
  inputRef?: Ref<HTMLInputElement>
  toggle?: boolean
}

export function PasswordInput({ id, inputRef, toggle = true, className, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="auth-password">
      <input
        {...props}
        id={id}
        ref={inputRef}
        type={visible ? 'text' : 'password'}
        className={['auth-input', 'auth-input-password', className].filter(Boolean).join(' ')}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      {toggle && (
        <button
          type="button"
          className="auth-show"
          aria-controls={id}
          aria-pressed={visible}
          aria-label="Show password"
          onClick={() => setVisible((value) => !value)}
        >
          Show
        </button>
      )}
    </div>
  )
}
