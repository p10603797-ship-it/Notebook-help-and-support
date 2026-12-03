import { useRef, useState, type ReactNode } from 'react';
import { useDismiss } from '../../hooks';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  hidden?: boolean;
  separatorBefore?: boolean;
}

interface Props {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  items: MenuItem[];
  align?: 'left' | 'right';
  direction?: 'down' | 'up';
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function Menu({ trigger, items, align = 'right', direction = 'down', onOpenChange, className }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const set = (v: boolean) => {
    setOpen(v);
    onOpenChange?.(v);
  };
  useDismiss(ref, open, () => set(false));
  const visible = items.filter((i) => !i.hidden);

  return (
    <div className={`menu-anchor ${className ?? ''}`} ref={ref}>
      {trigger({ open, toggle: () => set(!open) })}
      {open && (
        <div className={`menu align-${align} drop-${direction}`} role="menu">
          {visible.map((item, i) => (
            <div key={item.label}>
              {item.separatorBefore && i > 0 && <div className="menu-sep" />}
              <button
                type="button"
                role="menuitem"
                className={`menu-item ${item.danger ? 'danger' : ''}`}
                onClick={() => {
                  set(false);
                  item.onSelect();
                }}
              >
                {item.icon}
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
