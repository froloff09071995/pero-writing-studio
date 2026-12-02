import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getLang } from './i18n';
import './styles/global.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
document.documentElement.lang = getLang();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
