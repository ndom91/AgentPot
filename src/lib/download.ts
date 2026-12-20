type ExportFormat = 'json' | 'jsonl' | 'csv'

export function exportFilename(stem: string, format: ExportFormat) {
  const timestamp = new Date().toISOString().replaceAll(':', '-')
  return `${stem}-${timestamp}.${format}`
}

export function downloadBlob(file: Blob, stem: string, format: ExportFormat) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = exportFilename(stem, format)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
