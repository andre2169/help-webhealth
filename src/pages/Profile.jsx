import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  confirmEmailChange,
  confirmEmailVerification,
  confirmPasswordChange,
  generateMfaRecoveryCodes,
  getMfaRecoveryCodeStatus,
  requestEmailChange,
  requestEmailVerification,
  requestPasswordChange,
  updateMe,
} from "../api/api";
import Icon from "../components/Icon";
import PasswordField from "../components/PasswordField";
import Topbar from "../components/Topbar";
import UserAvatar from "../components/UserAvatar";
import { useAuth } from "../context/AuthContext";
import {
  fileToAvatarDataUrl,
  getUserAvatar,
  removeUserAvatar,
  saveUserAvatar,
} from "../utils/avatar";
import {
  BRAZIL_PHONE_HINT,
  BRAZIL_PHONE_MAX_LENGTH,
  onlyDigits,
  parsePhoneValue,
  validateEmail,
  validateName,
  validatePassword,
  validatePhone,
  validateShortText,
} from "../utils/validation";

const ROLE_LABELS = {
  user: "Usuário",
  technician: "Técnico",
  admin: "Administrador",
};

const PROFILE_LIMITS = {
  name: 100,
  email: 254,
  password: 72,
  jobTitle: 40,
  department: 30,
  unitName: 80,
};

const DEFAULT_RESEND_SECONDS = 300;

function verificationMessage(result, fallback) {
  const minutes = result?.expires_in_minutes;
  const expiration = minutes ? ` O código expira em ${minutes} minutos.` : "";
  return `${result?.message || fallback}${expiration}`;
}

function secondsFromVerification(result) {
  return Number(result?.expires_in_minutes || 15) * 60;
}

function resendSecondsFromVerification(result) {
  return Number(result?.resend_after_seconds || DEFAULT_RESEND_SECONDS);
}

function formatTimer(seconds) {
  const safeSeconds = Math.max(0, seconds);
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = String(safeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

export default function Profile() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, refreshUser, logout } = useAuth();
  const profileNotice = location.state?.notice || "";
  const initialPhone = parsePhoneValue(user?.phone);
  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState(initialPhone);
  const [jobTitle, setJobTitle] = useState(user?.job_title || "");
  const [department, setDepartment] = useState(user?.department || "");
  const [unitName, setUnitName] = useState(user?.unit_name || "");
  const [notificationPreference, setNotificationPreference] = useState(
    user?.notification_preference || "email"
  );
  const [avatarSrc, setAvatarSrc] = useState(() => getUserAvatar(user));

  const [newEmail, setNewEmail] = useState(user?.email || "");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailAwaitingCode, setEmailAwaitingCode] = useState(false);
  const [emailTimeLeft, setEmailTimeLeft] = useState(0);
  const [emailResendLeft, setEmailResendLeft] = useState(0);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordCode, setPasswordCode] = useState("");
  const [passwordAwaitingCode, setPasswordAwaitingCode] = useState(false);
  const [passwordTimeLeft, setPasswordTimeLeft] = useState(0);
  const [passwordResendLeft, setPasswordResendLeft] = useState(0);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const profileSaveLock = useRef(false);
  const [avatarMessage, setAvatarMessage] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyAwaitingCode, setVerifyAwaitingCode] = useState(false);
  const [verifyTimeLeft, setVerifyTimeLeft] = useState(0);
  const [verifyResendLeft, setVerifyResendLeft] = useState(0);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMessage, setVerifyMessage] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const verifyLock = useRef(false);
  const [verifyDeadlines, setVerifyDeadlines] = useState({ expiresAt: 0, resendAt: 0 });
  const [recoveryRemaining, setRecoveryRemaining] = useState(null);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryMessage, setRecoveryMessage] = useState("");

  useEffect(() => {
    if (!user || !["admin", "technician"].includes(user.role)) return undefined;
    let active = true;
    getMfaRecoveryCodeStatus()
      .then((result) => active && setRecoveryRemaining(result.remaining))
      .catch(() => active && setRecoveryRemaining(null));
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    setName(user?.name || "");
    const parsedPhone = parsePhoneValue(user?.phone);
    setPhone(parsedPhone);
    setJobTitle(user?.job_title || "");
    setDepartment(user?.department || "");
    setUnitName(user?.unit_name || "");
    setNotificationPreference(user?.notification_preference || "email");
    setNewEmail(user?.email || "");
    setAvatarSrc(getUserAvatar(user));
  }, [user]);

  useEffect(() => {
    if (!emailAwaitingCode || (emailTimeLeft <= 0 && emailResendLeft <= 0)) return undefined;

    const timer = window.setInterval(() => {
      setEmailTimeLeft((current) => Math.max(0, current - 1));
      setEmailResendLeft((current) => Math.max(0, current - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [emailAwaitingCode, emailTimeLeft, emailResendLeft]);

  useEffect(() => {
    if (!passwordAwaitingCode || (passwordTimeLeft <= 0 && passwordResendLeft <= 0)) return undefined;

    const timer = window.setInterval(() => {
      setPasswordTimeLeft((current) => Math.max(0, current - 1));
      setPasswordResendLeft((current) => Math.max(0, current - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [passwordAwaitingCode, passwordTimeLeft, passwordResendLeft]);

  useEffect(() => {
    if (!verifyDeadlines.expiresAt && !verifyDeadlines.resendAt) return undefined;
    const updateTimers = () => {
      const now = Date.now();
      setVerifyTimeLeft(Math.max(0, Math.ceil((verifyDeadlines.expiresAt - now) / 1000)));
      setVerifyResendLeft(Math.max(0, Math.ceil((verifyDeadlines.resendAt - now) / 1000)));
    };
    const timer = window.setInterval(updateTimers, 1000);
    window.addEventListener("focus", updateTimers);
    document.addEventListener("visibilitychange", updateTimers);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateTimers);
      document.removeEventListener("visibilitychange", updateTimers);
    };
  }, [verifyDeadlines]);

  async function saveProfile(event) {
    event.preventDefault();
    if (profileSaveLock.current) return;
    profileSaveLock.current = true;
    setProfileSaving(true);
    setError("");
    setMessage("");
    try {
      await updateMe({
        name: validateName(name),
        phone: validatePhone(phone),
        jobTitle: validateShortText(jobTitle, "Cargo", { maxLength: PROFILE_LIMITS.jobTitle }),
        department: validateShortText(department, "Setor", { maxLength: PROFILE_LIMITS.department }),
        unitName: validateShortText(unitName, "Unidade", { maxLength: PROFILE_LIMITS.unitName }),
        notificationPreference,
      });
      await refreshUser();
      setMessage("Perfil atualizado.");
    } catch (err) {
      setError(err.message);
    } finally {
      profileSaveLock.current = false;
      setProfileSaving(false);
    }
  }

  async function createRecoveryCodes(event) {
    event.preventDefault();
    setRecoveryError("");
    setRecoveryMessage("");
    setRecoveryBusy(true);
    try {
      const result = await generateMfaRecoveryCodes(recoveryPassword);
      setRecoveryCodes(result.codes);
      setRecoveryRemaining(result.remaining);
      setRecoveryPassword("");
      setRecoveryMessage("Guarde estes códigos agora. Eles não serão exibidos novamente.");
    } catch (err) {
      setRecoveryError(err.message);
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function copyRecoveryCodes() {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setRecoveryMessage("Códigos copiados. Guarde-os em local protegido.");
    } catch {
      setRecoveryError("Não foi possível copiar automaticamente. Selecione os códigos e copie-os.");
    }
  }

  async function requestEmailCode(event) {
    event?.preventDefault();
    setEmailError("");
    setEmailMessage("");
    setEmailBusy(true);
    try {
      const result = await requestEmailChange({
        newEmail: validateEmail(newEmail),
        currentPassword: emailPassword,
      });
      setEmailAwaitingCode(true);
      setEmailTimeLeft(secondsFromVerification(result));
      setEmailResendLeft(resendSecondsFromVerification(result));
      setEmailCode("");
      setEmailMessage(verificationMessage(result, "Código enviado para confirmação do email."));
    } catch (err) {
      setEmailError(err.message);
    } finally {
      setEmailBusy(false);
    }
  }

  async function confirmEmailCode(event) {
    event.preventDefault();
    setEmailError("");
    setEmailMessage("");
    setEmailBusy(true);
    try {
      await confirmEmailChange({
        newEmail: validateEmail(newEmail),
        code: emailCode,
      });
      setEmailPassword("");
      setEmailCode("");
      setEmailAwaitingCode(false);
      setEmailTimeLeft(0);
      setEmailResendLeft(0);
      await logout();
      navigate("/login", {
        replace: true,
        state: { notice: "Email alterado com sucesso. Entre novamente usando o novo email." },
      });
    } catch (err) {
      setEmailError(err.message);
    } finally {
      setEmailBusy(false);
    }
  }

  async function requestPasswordCode(event) {
    event?.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    setPasswordBusy(true);
    try {
      const result = await requestPasswordChange({
        currentPassword,
        newPassword: validatePassword(newPassword),
      });
      setPasswordAwaitingCode(true);
      setPasswordTimeLeft(secondsFromVerification(result));
      setPasswordResendLeft(resendSecondsFromVerification(result));
      setPasswordCode("");
      setPasswordMessage(verificationMessage(result, "Código enviado para confirmação da senha."));
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setPasswordBusy(false);
    }
  }

  async function confirmPasswordCode(event) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    setPasswordBusy(true);
    try {
      await confirmPasswordChange({
        newPassword: validatePassword(newPassword),
        code: passwordCode,
      });
      setCurrentPassword("");
      setNewPassword("");
      setPasswordCode("");
      setPasswordAwaitingCode(false);
      setPasswordTimeLeft(0);
      setPasswordResendLeft(0);
      await logout();
      navigate("/login", {
        replace: true,
        state: { notice: "Senha alterada com sucesso. Entre novamente usando a nova senha." },
      });
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setPasswordBusy(false);
    }
  }

  function resetEmailVerification() {
    setEmailAwaitingCode(false);
    setEmailCode("");
    setEmailTimeLeft(0);
    setEmailResendLeft(0);
    setEmailMessage("");
    setEmailError("");
  }

  function resetPasswordVerification() {
    setPasswordAwaitingCode(false);
    setPasswordCode("");
    setPasswordTimeLeft(0);
    setPasswordResendLeft(0);
    setPasswordMessage("");
    setPasswordError("");
  }

  async function handleAvatarChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setAvatarError("");
    setAvatarMessage("");
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      await updateMe({ avatarImage: dataUrl });
      saveUserAvatar(user, dataUrl);
      setAvatarSrc(dataUrl);
      await refreshUser();
      setAvatarMessage("Foto atualizada e salva no perfil.");
    } catch (err) {
      setAvatarError(err.message);
    }
  }

  async function handleRemoveAvatar() {
    setAvatarError("");
    setAvatarMessage("");
    try {
      await updateMe({ avatarImage: "" });
      removeUserAvatar(user);
      setAvatarSrc("");
      await refreshUser();
      setAvatarMessage("Foto removida do perfil.");
    } catch (err) {
      setAvatarError(err.message);
    }
  }

  async function requestVerifyEmailCode() {
    if (verifyLock.current || Date.now() < verifyDeadlines.resendAt) return;
    verifyLock.current = true;
    setVerifyError("");
    setVerifyMessage("");
    setVerifyBusy(true);
    try {
      const result = await requestEmailVerification();
      if (result.status === "ok") {
        await refreshUser();
        return;
      }
      const expiresIn = secondsFromVerification(result);
      const resendIn = resendSecondsFromVerification(result);
      setVerifyAwaitingCode(true);
      setVerifyCode("");
      setVerifyTimeLeft(expiresIn);
      setVerifyResendLeft(resendIn);
      setVerifyDeadlines({ expiresAt: Date.now() + expiresIn * 1000, resendAt: Date.now() + resendIn * 1000 });
      if (result.delivery === "unavailable") {
        setVerifyError(result.message || "Não foi possível enviar o código. Tente novamente mais tarde ou contate o suporte.");
      } else {
        setVerifyMessage(verificationMessage(result, "Código enviado para confirmar seu email."));
      }
    } catch (err) {
      if (err.status === 429) {
        const wait = err.retryAfterSeconds || DEFAULT_RESEND_SECONDS;
        setVerifyResendLeft(wait);
        setVerifyDeadlines((current) => ({ ...current, resendAt: Date.now() + wait * 1000 }));
      }
      setVerifyError(err.message);
    } finally {
      verifyLock.current = false;
      setVerifyBusy(false);
    }
  }

  async function confirmVerifyEmailCode(event) {
    event.preventDefault();
    if (verifyLock.current) return;
    setVerifyError("");
    setVerifyMessage("");
    if (verifyCode.length !== 6) {
      setVerifyError("Digite os 6 números do código recebido por email.");
      return;
    }
    if (verifyDeadlines.expiresAt && Date.now() >= verifyDeadlines.expiresAt) {
      setVerifyError("O código expirou. Clique em Reenviar código para receber um novo.");
      return;
    }
    verifyLock.current = true;
    setVerifyBusy(true);
    try {
      await confirmEmailVerification({ code: verifyCode });
      setVerifyAwaitingCode(false);
      setVerifyCode("");
      setVerifyTimeLeft(0);
      setVerifyResendLeft(0);
      setVerifyDeadlines({ expiresAt: 0, resendAt: 0 });
      await refreshUser();
      setVerifyMessage("Email confirmado. Agora você pode abrir chamados.");
    } catch (err) {
      setVerifyError(err.message);
    } finally {
      verifyLock.current = false;
      setVerifyBusy(false);
    }
  }

  return (
    <>
      <Topbar title="Perfil" subtitle="Dados da sua conta" />
      <main className="main profile-page">
        {profileNotice && <p className="success">{profileNotice}</p>}
        {error && <p className="error">{error}</p>}
        {message && <p className="success">{message}</p>}

        <div className={`profile-overview-grid${["admin", "technician"].includes(user?.role) ? "" : " is-basic"}`}>
          <section className="profile-identity panel">
          <div className="profile-identity-main">
            <UserAvatar user={user} src={avatarSrc} size={76} className="profile-avatar" />
            <div className="profile-identity-text">
              <span>Minha conta</span>
              <h3>{user?.name || "Usuário"}</h3>
              <p>{ROLE_LABELS[user?.role] || user?.role || "Usuário"}</p>
            </div>
          </div>
          <div className="profile-avatar-actions">
            <input
              id="profile-avatar-file"
              className="avatar-input"
              type="file"
              accept="image/*"
              onChange={handleAvatarChange}
            />
            <label className="avatar-upload-button" htmlFor="profile-avatar-file">
              <Icon name="camera" />
              Alterar foto
            </label>
            {avatarSrc && (
              <button type="button" className="ghost" onClick={handleRemoveAvatar}>
                <Icon name="trash" />
                Remover
              </button>
            )}
            {avatarError && <p className="error compact-feedback">{avatarError}</p>}
            {avatarMessage && <p className="success compact-feedback">{avatarMessage}</p>}
          </div>
          </section>

        {["admin", "technician"].includes(user?.role) && (
          <section className="panel mfa-recovery-panel">
            <div className="mfa-recovery-heading">
              <div>
                <h3><Icon name="shield" /> CÓDIGOS DE RECUPERAÇÃO MFA</h3>
                <p className="muted-note">Códigos de uso único para entrar se você não conseguir receber o código por email. Restantes: {recoveryRemaining ?? "indisponível"}.</p>
              </div>
            </div>
            {recoveryCodes.length === 0 ? (
              <form className="mfa-recovery-generate" onSubmit={createRecoveryCodes}>
                <label htmlFor="mfa-recovery-current-password">Confirme sua senha atual</label>
                <div className="mfa-recovery-actions">
                  <PasswordField
                    id="mfa-recovery-current-password"
                    value={recoveryPassword}
                    onChange={(event) => setRecoveryPassword(event.target.value)}
                    autoComplete="current-password"
                    maxLength={PROFILE_LIMITS.password}
                    required
                  />
                  <button type="submit" className="secondary" disabled={recoveryBusy || !recoveryPassword}>
                    <Icon name="key" />
                    {recoveryBusy ? "Gerando…" : "Gerar novos códigos"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mfa-recovery-once" role="status">
                <div className="mfa-recovery-code-list">
                  {recoveryCodes.map((code) => <code key={code}>{code}</code>)}
                </div>
                <button type="button" className="secondary small" onClick={copyRecoveryCodes}>
                  <Icon name="copy" /> Copiar códigos
                </button>
              </div>
            )}
            <p className="field-hint">Gerar novos códigos invalida os anteriores ainda não utilizados. Cada código funciona uma única vez.</p>
            {recoveryError && <p className="error compact-feedback">{recoveryError}</p>}
            {recoveryMessage && <p className="success compact-feedback">{recoveryMessage}</p>}
          </section>
          )}
        </div>

        {user && !user.email_verified && (
          <form className="panel email-verification-panel" aria-labelledby="email-verification-title" onSubmit={confirmVerifyEmailCode}>
            <div>
              <h3 id="email-verification-title">
                <Icon name="shield" />
                Confirmar email
              </h3>
              <p className="muted-note">
                Confirme o email da conta para abrir chamados e receber códigos de segurança.
              </p>
            </div>

            <div className="email-verification-actions">
              {!verifyAwaitingCode && (
                <p className="field-hint">
                  Se o código já chegou, digite abaixo. Se não recebeu ou expirou, envie um novo código.
                </p>
              )}
              {(verifyAwaitingCode || verifyResendLeft > 0) && (
                <div className={`code-timer ${verifyTimeLeft <= 60 ? "is-ending" : ""}`}>
                  <Icon name="clock" />
                  {verifyAwaitingCode && <span>{verifyTimeLeft > 0 ? `Expira em ${formatTimer(verifyTimeLeft)}` : "Código expirado. Solicite um novo código."}</span>}
                  <span className="resend-hint">
                    {verifyResendLeft > 0 ? `Reenvio em ${formatTimer(verifyResendLeft)}` : "Reenvio liberado"}
                  </span>
                </div>
              )}
              <label htmlFor="email-verification-code">Código recebido por email</label>
              <div className="verification-inline-form email-confirmation-form">
                <input
                  id="email-verification-code"
                  inputMode="numeric"
                  maxLength={6}
                  value={verifyCode}
                  onChange={(e) => {
                    setVerifyCode(e.target.value.replace(/\D/g, ""));
                    setVerifyError("");
                  }}
                  placeholder="000000"
                  autoComplete="one-time-code"
                  disabled={verifyBusy}
                  required
                />
                <button
                  type="submit"
                  className="secondary"
                  disabled={verifyBusy || verifyCode.length !== 6 || (verifyAwaitingCode && verifyTimeLeft <= 0)}
                >
                  <Icon name="check" />
                  Confirmar
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={requestVerifyEmailCode}
                  disabled={verifyBusy || verifyResendLeft > 0}
                >
                  <Icon name="refresh" />
                  {verifyBusy ? "Processando..." : "Reenviar código"}
                </button>
              </div>
            </div>

            {verifyError && <p className="error compact-feedback" role="alert">{verifyError}</p>}
            {verifyMessage && <p className="success compact-feedback" role="status">{verifyMessage}</p>}
          </form>
        )}

        <div className="dashboard-grid">
          <form className="panel" onSubmit={saveProfile}>
            <h3>
              <Icon name="user" />
              DADOS DO PERFIL
            </h3>
            <label>Nome</label>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={PROFILE_LIMITS.name} />
            <label>Telefone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(onlyDigits(e.target.value, BRAZIL_PHONE_MAX_LENGTH))}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={BRAZIL_PHONE_MAX_LENGTH}
              placeholder={BRAZIL_PHONE_HINT}
              autoComplete="tel-national"
            />
            <p className="field-hint">Use apenas números do Brasil: DDD + número, sem +55.</p>
            <label>Cargo ou função</label>
            <input
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="Ex.: recepção, enfermagem, técnico de TI"
              maxLength={PROFILE_LIMITS.jobTitle}
            />
            <label>Setor</label>
            <input
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="Ex.: UTI, laboratório, farmácia"
              maxLength={PROFILE_LIMITS.department}
            />
            <label>Unidade</label>
            <input
              value={unitName}
              onChange={(e) => setUnitName(e.target.value)}
              placeholder="Ex.: UPA Centro, UBS Bairro"
              maxLength={PROFILE_LIMITS.unitName}
            />
            <label>Preferência de notificação</label>
            <select
              value={notificationPreference}
              onChange={(e) => setNotificationPreference(e.target.value)}
            >
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="both">Email e WhatsApp</option>
            </select>
            <p className="field-hint">
              Técnicos com WhatsApp selecionado podem receber avisos de chamados conforme seu perfil e número cadastrado.
            </p>
            <button type="submit" disabled={profileSaving}>
              <Icon name="save" />
              {profileSaving ? "Salvando…" : "Salvar perfil"}
            </button>
          </form>

          <form
            className="panel secure-panel"
            onSubmit={emailAwaitingCode ? confirmEmailCode : requestEmailCode}
          >
            <h3>
              <Icon name="mail" />
              EMAIL DE ACESSO
            </h3>
            <p className="muted-note">Email atual: {user?.email}</p>
            <label>Novo email</label>
            <input
              type="email"
              value={newEmail}
              onChange={(e) => {
                setNewEmail(e.target.value);
                setEmailAwaitingCode(false);
                setEmailCode("");
                setEmailResendLeft(0);
                setEmailMessage("");
                setEmailError("");
              }}
              autoComplete="email"
              disabled={emailAwaitingCode}
              maxLength={PROFILE_LIMITS.email}
              required
            />
            <label>Senha atual</label>
            <PasswordField
              value={emailPassword}
              onChange={(e) => {
                setEmailPassword(e.target.value);
                setEmailError("");
              }}
              autoComplete="current-password"
              disabled={emailAwaitingCode}
              maxLength={PROFILE_LIMITS.password}
              required
            />
            {emailAwaitingCode && (
              <>
                <div className="verification-lock">
                  <Icon name="shield" />
                  <span>Digite o código recebido. Ele tem tempo limitado e só vale para este email.</span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => requestEmailCode()}
                    disabled={emailBusy || emailResendLeft > 0}
                  >
                    Reenviar código
                  </button>
                </div>
                <div className={`code-timer ${emailTimeLeft <= 60 ? "is-ending" : ""}`}>
                  <Icon name="clock" />
                  <span>{emailTimeLeft > 0 ? `Expira em ${formatTimer(emailTimeLeft)}` : "Código expirado"}</span>
                  <span className="resend-hint">
                    {emailResendLeft > 0 ? `Reenvio em ${formatTimer(emailResendLeft)}` : "Reenvio liberado"}
                  </span>
                </div>
                <label>Código recebido por email</label>
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={emailCode}
                  onChange={(e) => {
                    setEmailCode(e.target.value.replace(/\D/g, ""));
                    setEmailError("");
                  }}
                  placeholder="000000"
                  required
                />
                <button type="button" className="ghost small change-request" onClick={resetEmailVerification}>
                  Alterar email ou senha atual
                </button>
              </>
            )}
            {emailError && <p className="error compact-feedback">{emailError}</p>}
            {emailMessage && <p className="success compact-feedback">{emailMessage}</p>}
            <button
              type="submit"
              className="secondary"
              disabled={emailBusy || (emailAwaitingCode && (emailTimeLeft <= 0 || emailCode.length !== 6))}
            >
              <Icon name={emailAwaitingCode ? "check" : "mail"} />
              {emailBusy ? "Processando..." : emailAwaitingCode ? "Confirmar email" : "Enviar código"}
            </button>
          </form>

          <form
            className="panel secure-panel"
            onSubmit={passwordAwaitingCode ? confirmPasswordCode : requestPasswordCode}
          >
            <h3>
              <Icon name="lock" />
              SENHA
            </h3>
            <label>Senha atual</label>
            <PasswordField
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (passwordAwaitingCode) resetPasswordVerification();
                setPasswordError("");
              }}
              autoComplete="current-password"
              disabled={passwordAwaitingCode}
              maxLength={PROFILE_LIMITS.password}
              required
            />
            <label>Nova senha</label>
            <PasswordField
              minLength={10}
              value={newPassword}
              placeholder="Mínimo 10 caracteres"
              onChange={(e) => {
                setNewPassword(e.target.value);
                setPasswordAwaitingCode(false);
                setPasswordCode("");
                setPasswordResendLeft(0);
                setPasswordMessage("");
                setPasswordError("");
              }}
              autoComplete="new-password"
              disabled={passwordAwaitingCode}
              maxLength={PROFILE_LIMITS.password}
              required
            />
            {passwordAwaitingCode && (
              <>
                <div className="verification-lock">
                  <Icon name="shield" />
                  <span>Digite o código recebido. Ele tem tempo limitado e só vale para esta nova senha.</span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => requestPasswordCode()}
                    disabled={passwordBusy || passwordResendLeft > 0}
                  >
                    Reenviar código
                  </button>
                </div>
                <div className={`code-timer ${passwordTimeLeft <= 60 ? "is-ending" : ""}`}>
                  <Icon name="clock" />
                  <span>{passwordTimeLeft > 0 ? `Expira em ${formatTimer(passwordTimeLeft)}` : "Código expirado"}</span>
                  <span className="resend-hint">
                    {passwordResendLeft > 0
                      ? `Reenvio em ${formatTimer(passwordResendLeft)}`
                      : "Reenvio liberado"}
                  </span>
                </div>
                <label>Código recebido por email</label>
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={passwordCode}
                  onChange={(e) => {
                    setPasswordCode(e.target.value.replace(/\D/g, ""));
                    setPasswordError("");
                  }}
                  placeholder="000000"
                  required
                />
                <button type="button" className="ghost small change-request" onClick={resetPasswordVerification}>
                  Alterar senhas
                </button>
              </>
            )}
            {passwordError && <p className="error compact-feedback">{passwordError}</p>}
            {passwordMessage && <p className="success compact-feedback">{passwordMessage}</p>}
            <button
              type="submit"
              className="secondary"
              disabled={
                passwordBusy ||
                (passwordAwaitingCode && (passwordTimeLeft <= 0 || passwordCode.length !== 6))
              }
            >
              <Icon name="key" />
              {passwordBusy ? "Processando..." : passwordAwaitingCode ? "Confirmar senha" : "Enviar código"}
            </button>
          </form>
        </div>
      </main>
    </>
  );
}


