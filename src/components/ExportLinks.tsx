export function ExportLinks({ lure, conversation }: { lure?: string; conversation?: string }) {
  const params = new URLSearchParams()
  if (conversation) params.set('conversation', conversation)
  else if (lure) params.set('lure', lure)
  return (
    <div className="export-links">
      <span>Export {conversation ? 'session' : lure ? 'matching events' : 'all events'}:</span>
      {['json', 'jsonl'].map((format) => (
        <a key={format} download href={`/api/export?format=${format}&${params}`}>
          {format.toUpperCase()}
        </a>
      ))}
      <span>Includes sensitive evidence</span>
    </div>
  )
}
