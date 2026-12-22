"use client";

import { useActionState } from "react";
import { signInAction } from "@/app/actions";

export default function SignIn() {
  const [state, action, pending] = useActionState(signInAction, { error: "" });
  return (
    <form action={action} className="panel narrow">
      <h1>Merchant sign in</h1>
      <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
      <button disabled={pending}>Sign in</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </form>
  );
}
