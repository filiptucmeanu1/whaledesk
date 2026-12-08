/**
 * Punctul de intrare: încarcă stilurile Tailwind și montează WHALEDESK X în #root.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import WhaleDeskX from './WhaleDeskX.jsx';
import './index.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <WhaleDeskX initialState={{}} />
  </React.StrictMode>,
);
