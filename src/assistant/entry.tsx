import { createRoot } from 'react-dom/client';
import { Assistant } from './Assistant';
import { request, type AssistantConfig } from './api';
import './widget.css';

async function start() {
  const container = document.getElementById('assistant');
  if (!container) return;
  const root = createRoot(container);
  try {
    const origin = new URL(import.meta.env.VITE_ASSISTANT_ORIGIN ?? '').origin;
    const parentOrigin = new URL(document.referrer).origin;
    if (origin !== window.location.origin || origin === parentOrigin || window.parent === window) return;
    const response = await request('/config', { signal: AbortSignal.timeout(8000) });
    const config: AssistantConfig = await response.json();
    if (!config.enabled) throw new Error('Unavailable');
    root.render(<Assistant config={config} parentOrigin={parentOrigin} />);
  } catch {
    root.render(
      <p className="unavailable" role="status">
        The AI assistant is unavailable.
      </p>,
    );
  }
}
void start();
