import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, getRouteApi } from "@tanstack/react-router";
import { passwordSchema } from "@service-hub/shared";
import { ApiError, activateAccount, getActivation, getPasswordReset, resetPassword } from "../../api";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { AuthFrame } from "./AuthFrame";
import "../../styles/auth.css";

const activateRoute = getRouteApi("/activate");
const resetRoute = getRouteApi("/reset-password");

const activateSchema = z.object({
  password: passwordSchema,
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The two passwords don't match" });

type ActivateInput = z.infer<typeof activateSchema>;

/** The two kinds of one-time link: same page, own wording and endpoints. */
const MODES = {
  activate: {
    title: "Activate your account", checking: "Checking your invitation link…",
    welcome: (name: string) => `Welcome, ${name}. Choose a password for`,
    submit: "Activate account", busy: "Activating…", failed: "Activation failed",
    done: (email?: string) => `Your account is active. Sign in with ${email} and your new password.`,
    load: getActivation, save: activateAccount,
  },
  reset: {
    title: "Choose a new password", checking: "Checking your password reset link…",
    welcome: (name: string) => `Hello ${name}. Choose a new password for`,
    submit: "Save new password", busy: "Saving…", failed: "The password could not be changed",
    done: (email?: string) => `Your password has been changed and you are signed out everywhere. Sign in with ${email} and your new password.`,
    load: getPasswordReset, save: resetPassword,
  },
} as const;

/**
 * Where an invitation link lands: the new person chooses their password, and
 * the account becomes active. The token in the link is the only credential.
 */
export function ActivateView() {
  const { token } = activateRoute.useSearch();
  return <ChoosePassword mode="activate" token={token} />;
}

/** Where an administrator's password reset link lands (v1.18). */
export function ResetPasswordView() {
  const { token } = resetRoute.useSearch();
  return <ChoosePassword mode="reset" token={token} />;
}

function ChoosePassword({ mode, token }: { mode: keyof typeof MODES; token: string | undefined }) {
  const text = MODES[mode];
  const [account, setAccount] = useState<{ email: string; name: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<ActivateInput>({
    resolver: zodResolver(activateSchema),
    defaultValues: { password: "", confirm: "" },
    mode: "onTouched",
  });

  useEffect(() => {
    let live = true;
    text.load(token ?? "")
      .then((result) => { if (live) setAccount(result); })
      .catch((error: unknown) => { if (live) setLinkError(error instanceof Error ? error.message : "This link can't be used."); });
    return () => { live = false; };
  }, [token, text]);

  const onSubmit = handleSubmit(async ({ password }) => {
    try {
      await text.save(token ?? "", password);
      setDone(true);
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors?.password) {
        setError("password", { message: error.fieldErrors.password });
      } else {
        setLinkError(error instanceof Error ? error.message : text.failed);
      }
    }
  });

  return (
    <AuthFrame>
      <main className="auth-body auth-body-single">
        <div className="auth-card auth-card-boxed">
          <div className="auth-eyebrow">entervo smart · Service Hub</div>
          <h1 className="auth-title">{text.title}</h1>

          {linkError && (
            <div className="callout callout-danger" role="alert">
              <Icon name="alert" size={16} /><div>{linkError}</div>
            </div>
          )}

          {!linkError && !account && <p className="auth-desc">{text.checking}</p>}

          {done && (
            <>
              <div className="callout callout-success" role="status">
                <Icon name="check" size={16} /><div>{text.done(account?.email)}</div>
              </div>
              <Link to="/login" className="btn btn-primary btn-lg btn-block auth-submit">Go to sign in <Icon name="arrowRight" /></Link>
            </>
          )}

          {account && !done && !linkError && (
            <form onSubmit={onSubmit} noValidate>
              <p className="auth-desc">{text.welcome(account.name)} <strong>{account.email}</strong>.</p>
              <Field label="New password" required hint="At least 12 characters, with upper- and lower-case letters and a digit" error={errors.password?.message}>
                <input {...register("password")} type="password" autoComplete="new-password" autoFocus
                  className={`form-input${errors.password ? " error" : ""}`} />
              </Field>
              <Field label="Repeat password" required error={errors.confirm?.message}>
                <input {...register("confirm")} type="password" autoComplete="new-password"
                  className={`form-input${errors.confirm ? " error" : ""}`} />
              </Field>
              <button type="submit" className="btn btn-primary btn-lg btn-block auth-submit" disabled={isSubmitting}>
                {isSubmitting ? text.busy : <>{text.submit} <Icon name="arrowRight" /></>}
              </button>
            </form>
          )}
        </div>
      </main>
    </AuthFrame>
  );
}
