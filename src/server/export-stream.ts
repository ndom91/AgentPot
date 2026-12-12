let active = 0

export function exportStream(rows: Generator<unknown>, json: boolean, signal: AbortSignal) {
  if (active >= 2) return null
  active++
  const encoder = new TextEncoder()
  let first = true
  let closed = false
  let abort: () => void
  function release() {
    if (closed) return
    closed = true
    active--
    signal.removeEventListener('abort', abort)
    rows.return(undefined)
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      abort = () => {
        controller.error(signal.reason)
        release()
      }
      if (signal.aborted) return abort()
      signal.addEventListener('abort', abort, { once: true })
      if (json) controller.enqueue(encoder.encode('['))
    },
    pull(controller) {
      try {
        const row = rows.next()
        if (row.done) {
          if (json) controller.enqueue(encoder.encode(']'))
          controller.close()
          release()
          return
        }
        const line = JSON.stringify(row.value)
        controller.enqueue(encoder.encode(json ? (first ? line : `,${line}`) : `${line}\n`))
        first = false
      } catch (error) {
        release()
        throw error
      }
    },
    cancel: release,
  })
}
