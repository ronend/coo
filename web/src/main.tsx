import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, SignIn } from './App';
import { start } from './auth';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

start().then(
  (state) => state !== 'leaving' && root.render(<StrictMode>{state === 'signed-in' ? <App /> : <SignIn />}</StrictMode>),
  () => root.render(<StrictMode><SignIn failed /></StrictMode>),
);
