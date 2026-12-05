import { toLocalMobile, isValidLocalMobile } from '../utils/phone.js';

// Mobile number with a fixed +63 in front: people type only the 10 digits
// (9XX XXX XXXX). Pasting 09…, 63… or +63… works too.
// `value` and `onChange` use the 10 local digits.
export default function PhoneInput({ id, value, onChange, required = false, variant = 'field', describedBy, autoFocus = false }) {
  const local = toLocalMobile(value);
  const showError = local.length > 0 && local.length === 10 && !isValidLocalMobile(local);
  return <span className={`phone-input phone-input-${variant}${showError ? ' has-error' : ''}`}>
    <span className="phone-input-prefix" aria-hidden="true">+63</span>
    <input
      id={id}
      type="tel"
      inputMode="numeric"
      autoComplete="tel-national"
      placeholder="9XX XXX XXXX"
      pattern="9[0-9]{9}"
      maxLength={13}
      required={required}
      autoFocus={autoFocus}
      aria-describedby={describedBy}
      aria-invalid={showError || undefined}
      title="10 digits after +63, starting with 9"
      value={local}
      onChange={event => onChange(toLocalMobile(event.target.value))}
    />
  </span>;
}
