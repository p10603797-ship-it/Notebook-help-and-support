// Deterministic colours so each person keeps the same colour everywhere.

const GRADIENTS = [
  ['#7a5cff', '#b06bff'],
  ['#ff7a59', '#ffb36b'],
  ['#1fb5a6', '#58d6a8'],
  ['#3d8bff', '#6fc3ff'],
  ['#e9508f', '#ff8fb3'],
  ['#f2a20c', '#ffd25e'],
  ['#5b6cff', '#9b8cff'],
  ['#14a1c4', '#4fd1e8'],
  ['#c454e6', '#ff7ad9'],
  ['#2fb35c', '#8adf6b'],
];

// Sender-name colours inside group chats (readable in light and dark themes).
const NAME_COLORS = ['#7a5cff', '#e0603f', '#0f9e8f', '#2f7be6', '#d23f7e', '#c27c00', '#5867f0', '#0a91b3', '#a73fcc', '#26994d'];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function avatarGradient(seed: string) {
  const [a, b] = GRADIENTS[hash(seed) % GRADIENTS.length];
  return `linear-gradient(135deg, ${a}, ${b})`;
}

export function nameColor(seed: string) {
  return NAME_COLORS[hash(seed) % NAME_COLORS.length];
}
