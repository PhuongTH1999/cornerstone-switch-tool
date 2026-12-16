import { forwardRef, type InputHTMLAttributes } from 'react'
import { PAIR_CODE_LENGTH } from '../../lib/helper/protocol'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string, onChange: (code: string) => void }

/** The box for the code the helper shows in the Terminal. */
const PairCodeInput = forwardRef<HTMLInputElement, Props>(function PairCodeInput({ value, onChange, ...rest }, ref) {
  return (
    <input ref={ref} className="hp-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" spellCheck={false}
      value={value} onChange={event => onChange(event.target.value.replace(/\D/g, '').slice(0, PAIR_CODE_LENGTH))} {...rest} />
  )
})
export default PairCodeInput
