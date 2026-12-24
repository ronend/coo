import { signIn, signOut } from './auth';
import { FileList } from './papers/FileList';

export function App() {
  return (
    <>
      <header>
        <h1>coo</h1>
        <button onClick={signOut}>Sign out</button>
      </header>
      <main>
        <FileList />
      </main>
    </>
  );
}

export function SignInFailed() {
  return (
    <main>
      <h1>coo</h1>
      <p role="alert">Sign-in didn't work.</p>
      <button onClick={signIn}>Sign in</button>
    </main>
  );
}
