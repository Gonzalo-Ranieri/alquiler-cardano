import { DownloadIcon } from './icons.tsx'

/**
 * Save a value to a file.
 *
 * The unsigned transaction travels as the CBOR *hex* a CIP-30 wallet's
 * `signTx` takes, so the file is a `.cbor.hex` text file — not binary.
 */
export default function DownloadButton({
  text,
  fileName,
  label = 'Download',
}: {
  text: string
  fileName: string
  label?: string
}) {
  function download() {
    const blob = new Blob([text], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <button type="button" className="btn btn--secondary" onClick={download}>
      <DownloadIcon />
      <span>{label}</span>
    </button>
  )
}
