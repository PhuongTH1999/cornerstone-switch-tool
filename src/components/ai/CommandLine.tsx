import { HELPER_PROBLEM } from '../../lib/helper/protocol'
import CopyButton from './CopyButton'

/** A command to run in the Terminal, with a copy button. Empty: this App Hub has none that works, so it says why. */
export default function CommandLine({ command }: { command: string }) {
  if (!command) return <p className="hp-text hp-no-cmd">{HELPER_PROBLEM}</p>
  return (
    <div className="hp-cmd">
      <code>{command}</code>
      <CopyButton text={command} name={`Chép lệnh ${command}`} />
    </div>
  )
}
