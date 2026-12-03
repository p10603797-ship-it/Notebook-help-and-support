import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  label: string;
  error?: string | null;
  hint?: ReactNode;
  success?: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  counter?: { value: number; max: number };
}

export const TextField = forwardRef<HTMLInputElement, Props>(function TextField(
  { label, error, hint, success, prefix, suffix, counter, type = 'text', className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [reveal, setReveal] = useState(false);
  const isPassword = type === 'password';
  const describedBy = error || hint || success ? `${inputId}-desc` : undefined;

  return (
    <div className={`field ${error ? 'has-error' : ''} ${className ?? ''}`}>
      <label className="field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="field-control">
        {prefix && <span className="field-prefix">{prefix}</span>}
        <input
          ref={ref}
          id={inputId}
          type={isPassword && reveal ? 'text' : type}
          className={`input ${prefix ? 'has-prefix' : ''} ${suffix || isPassword ? 'has-suffix' : ''}`}
          aria-invalid={!!error || undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        {(suffix || isPassword) && (
          <span className="field-suffix">
            {suffix}
            {isPassword && (
              <button
                type="button"
                className="icon-btn sm"
                aria-label={reveal ? 'Hide password' : 'Show password'}
                title={reveal ? 'Hide password' : 'Show password'}
                onClick={() => setReveal((v) => !v)}
              >
                {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            )}
          </span>
        )}
      </div>
      {error ? (
        <div className="field-error" id={describedBy} role="alert">
          <AlertCircle size={15} /> {error}
        </div>
      ) : success ? (
        <div className="field-hint field-ok" id={describedBy}>
          <CheckCircle2 size={15} /> {success}
        </div>
      ) : hint || counter ? (
        <div className="field-hint" id={describedBy}>
          {hint}
          {counter && (
            <span className="counter">
              {counter.value}/{counter.max}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
});
