import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, SignInFailed } from './App';
import { start } from './auth';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

start().then(
  (signedIn) => signedIn && root.render(<StrictMode><App /></StrictMode>),
  () => root.render(<SignInFailed />),
);
