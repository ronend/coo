import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SignIn } from './SignIn';
import { start } from './auth';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
const showApp = () => root.render(<StrictMode><App /></StrictMode>);
const askToSignIn = (failed: boolean) =>
  root.render(<StrictMode><SignIn failed={failed} onDone={showApp} /></StrictMode>);

start().then((signedIn) => (signedIn ? showApp() : askToSignIn(false)), () => askToSignIn(true));
