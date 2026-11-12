import { useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type PasswordInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'type'>;

export function PasswordInput({ id, className, disabled, ...props }: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);

  return (
    <span className="password-input">
      <input {...props} id={inputId} disabled={disabled} type={visible ? 'text' : 'password'}
        className={['password-input-control', className].filter(Boolean).join(' ')} />
      <button type="button" className="password-input-toggle" disabled={disabled}
        aria-label={visible ? 'Hide password' : 'Show password'} aria-controls={inputId}
        onClick={() => setVisible(current => !current)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </span>
  );
}
