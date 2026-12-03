import { useState } from 'react';
import { Users } from 'lucide-react';
import { avatarGradient } from '../../lib/colors';
import { initials } from '../../lib/format';
import { avatarUrl } from '../../lib/storage';

interface Props {
  path?: string | null;
  /** A local preview URL (takes priority over path). */
  src?: string | null;
  name: string | null | undefined;
  seed: string;
  size?: number;
  online?: boolean;
  group?: boolean;
  className?: string;
}

export function Avatar({ path, src, name, seed, size = 44, online, group, className }: Props) {
  const url = src ?? avatarUrl(path);
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = url && failed !== url;
  return (
    <span
      className={`avatar ${className ?? ''}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden="true"
    >
      <span className="avatar-inner" style={{ background: showImage ? 'var(--surface-3)' : avatarGradient(seed) }}>
        {showImage ? (
          <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />
        ) : group && !name ? (
          <Users size={size * 0.46} />
        ) : (
          initials(name)
        )}
      </span>
      {online && <span className="avatar-status" />}
    </span>
  );
}
