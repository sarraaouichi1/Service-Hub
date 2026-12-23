import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "@tanstack/react-router";
import { loginSchema, type LoginInput } from "@service-hub/shared";
import { ApiError, signIn } from "../../api";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { useAuthConfig } from "../../queries";
import { AuthFrame } from "./AuthFrame";
import "../../styles/auth.css";

export function LoginView() {
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  // Demo accounts come from the server, which offers them only in a demo.
  const demo = useAuthConfig().data?.demo ?? null;

  const {
    register, handleSubmit, setError, setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
    mode: "onTouched",
  });

  const fillAccount = (email: string, password: string) => {
    setValue("email", email, { shouldValidate: true });
    setValue("password", password, { shouldValidate: true });
  };

  /**
   * A rejection arrives as a 401 or 422 carrying per-field messages, which are
   * handed to the field that produced them — so a server message lands in the
   * same slot as a client-side one and the two never stack.
   *
   * The server deliberately gives the same answer for a wrong password and an
   * unknown address, so this cannot be used to find out who has an account.
   */
  const onSubmit = handleSubmit(async ({ email, password }) => {
    setFailure(null);
    try {
      await signIn(email, password);
      await navigate({ to: "/" });
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors) {
        for (const [field, message] of Object.entries(error.fieldErrors)) {
          if (field === "email" || field === "password") setError(field, { message });
        }
        if (!error.fieldErrors.email && !error.fieldErrors.password) setFailure(error.message);
        return;
      }
      setFailure(error instanceof Error ? error.message : "Sign-in failed");
    }
  });

  return (
    <AuthFrame>
      <main className="auth-body">
        <div className="auth-split">
          {/* Decorative: the words over it say what the page is. */}
          <aside className="auth-photo" >
            <img src="/login/sign-in.webp" alt="" className="auth-photo-img" />
            <div className="auth-photo-text">
              <div className="auth-photo-eyebrow">entervo smart</div>
              <p className="auth-photo-title">Service Hub</p>
              <p className="auth-photo-lead">
                Onboard customers onto entervo smart and follow each request from release to go-live, all in one place.
              </p>
              {/* Only Onboarding: Patch Management is switched off in production, so the sign-in page doesn't promise it. */}
              <div className="auth-photo-module"><Icon name="layers" size={18} /> Customer onboarding</div>
            </div>
          </aside>

          <div className="auth-form-side">
            <div className="auth-card">
              <div className="auth-eyebrow"><span><span className="auth-eyebrow-brand">entervo smart · </span>Service Hub</span></div>
              <h1 className="auth-title">Sign in</h1>
              <p className="auth-desc">Use the e-mail address and password from your invitation.</p>

              <form onSubmit={onSubmit} noValidate>
                <Field label="Email address" required error={errors.email?.message}>
                  <input
                    {...register("email")}
                    type="email"
                    autoComplete="username"
                    autoFocus
                    placeholder="name@company.com"
                    aria-invalid={errors.email || failure ? true : undefined}
                    className={`form-input${errors.email || failure ? " error" : ""}`}
                  />
                </Field>

                <Field label="Password" required error={errors.password?.message}>
                  <div className="auth-password">
                    <input
                      {...register("password")}
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      aria-invalid={errors.password || failure ? true : undefined}
                      className={`form-input${errors.password || failure ? " error" : ""}`}
                    />
                    <button
                      type="button"
                      className="auth-password-toggle"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword(v => !v)}
                    >
                      <Icon name={showPassword ? "eyeOff" : "eye"} size={18} />
                    </button>
                  </div>
                </Field>

                {/* One message, right above the button: the same for an unknown address and a wrong password. */}
                {failure && (
                  <div className="callout callout-danger" role="alert">
                    <Icon name="alert" size={16} />
                    <div>{failure}</div>
                  </div>
                )}

                <button type="submit" className="btn btn-primary btn-lg btn-block auth-submit" disabled={isSubmitting}>
                  {isSubmitting ? "Signing in…" : <>Sign in <span className="auth-submit-arrow"><Icon name="arrowRight" /></span></>}
                </button>
                {/* There is no password reset (deliberately, until SSO): say who can help. */}
                <p className="auth-help">Trouble signing in? Contact your Service Hub administrator.</p>
              </form>

              {demo && demo.accounts.length > 0 && (
                <section className="auth-demo-accounts" aria-labelledby="auth-demo-title">
                  <div className="auth-demo-head">
                    <h2 id="auth-demo-title" className="auth-demo-title">Demo accounts</h2>
                    <span className="auth-demo-tag">Test server only</span>
                  </div>
                  <div className="auth-demo-chips">
                    {demo.accounts.map(account => (
                      <button
                        key={account.email}
                        type="button"
                        className="btn btn-secondary btn-sm"
                        // Keep focus in the auto-focused email field. Its blur would
                        // show "Enter your email address", push the chips down between
                        // mousedown and mouseup, and the click would never fire.
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => fillAccount(account.email, demo.password)}
                      >
                        {account.label}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      </main>
    </AuthFrame>
  );
}
