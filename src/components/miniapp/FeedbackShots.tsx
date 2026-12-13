import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import Icon from '../Icon'

/** One screenshot; a link that fails to load shows a note instead of a broken image. */
function Shot({ src, alt, className }: { src: string, alt: string, className: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  if (failed) return <span className={`${className} fl-shot-failed`}>Không tải được ảnh</span>
  return <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

/** How long the drawer takes to slide out (matches the CSS) */
const CLOSE_MS = 200

/**
 * Screenshots the user attached to the feedback (from Webadmin). Click one to see it large in a drawer
 * that slides in from the right; ← → move between them, Escape closes. Pictures are not masked like the log text is.
 */

export default function FeedbackShots({ images }: { images: string[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const [closing, setClosing] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open !== null && !d.open) d.showModal()
    if (open === null && d.open) d.close()
  }, [open])

  // Slide out, then close (instantly when the user asks for less motion)
  const close = () => {
    if (closing || open === null) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setOpen(null); return }
    setClosing(true)
    window.setTimeout(() => { setClosing(false); setOpen(null) }, CLOSE_MS)
  }

  if (!images.length) {
    return (
      <div className="fl-shots">
        <h3 className="fl-shots-title">Ảnh chụp</h3>
        <p className="fl-shots-empty">Người dùng không gửi kèm ảnh.</p>
      </div>
    )
  }

  const move = (step: number) => setOpen(i => (i === null ? i : (i + step + images.length) % images.length))
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); move(1) }
    if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1) }
  }

  return (
    <div className="fl-shots">
      <h3 className="fl-shots-title">Ảnh chụp <span className="fl-muted">· {images.length} ảnh</span></h3>
      <ul className="fl-shots-list">
        {images.map((src, i) => (
          <li key={src}>
            <button type="button" className="fl-shot-btn" onClick={() => setOpen(i)} aria-label={`Phóng to ảnh ${i + 1} trên ${images.length}`}>
              <Shot src={src} alt="" className="fl-shot" />
            </button>
          </li>
        ))}
      </ul>
      <p className="fl-shots-note">Ảnh không được che thông tin nhạy cảm như log. Đừng gửi ra ngoài.</p>

      {/* A drawer from the right: the page stays visible on the left */}
      <dialog ref={dialog} className={`fl-shot-dialog${closing ? ' is-closing' : ''}`} aria-labelledby="fl-shot-title" onKeyDown={onKey}
        onCancel={event => { event.preventDefault(); close() }}
        onClick={event => { if (event.target === dialog.current) close() }}>
        {open !== null && (
          <div className="fl-shot-stage">
            <header className="fl-shot-head">
              <h2 id="fl-shot-title" className="fl-shot-heading">Ảnh người dùng gửi <span className="fl-muted num">{open + 1} / {images.length}</span></h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={close}>Đóng</button>
            </header>
            <div className="fl-shot-view">
              {images.length > 1 && <button type="button" className="fl-shot-nav is-prev" onClick={() => move(-1)} aria-label="Ảnh trước"><Icon name="arrow" size={18} className="fl-flip" /></button>}
              <Shot key={open} src={images[open]} alt={`Ảnh ${open + 1} trên ${images.length} người dùng gửi kèm góp ý`} className="fl-shot-large" />
              {images.length > 1 && <button type="button" className="fl-shot-nav is-next" onClick={() => move(1)} aria-label="Ảnh sau"><Icon name="arrow" size={18} /></button>}
            </div>
            {images.length > 1 && (
              <ul className="fl-shot-thumbs">
                {images.map((src, i) => (
                  <li key={src}>
                    <button type="button" className={`fl-shot-thumb${i === open ? ' is-on' : ''}`} onClick={() => setOpen(i)} aria-label={`Ảnh ${i + 1}`} aria-current={i === open}>
                      <Shot src={src} alt="" className="fl-shot-mini" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="fl-shot-warn">Ảnh không được che thông tin nhạy cảm như log. ← → để chuyển ảnh, Esc để đóng.</p>
          </div>
        )}
      </dialog>
    </div>
  )
}
