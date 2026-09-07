import { Resend } from "resend";

function getFrom(): string {
  return process.env.EMAIL_FROM || "AlphaScan <onboarding@resend.dev>";
}

async function sendMail(opts: {
  to: string;
  subject: string;
  html: string;
  fallbackLog: string;
}): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.warn("[mail] RESEND_API_KEY missing —", opts.fallbackLog);
    return { ok: true };
  }
  try {
    const resend = new Resend(key);
    const { error } = await resend.emails.send({
      from: getFrom(),
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
    });
    if (error) {
      console.warn("[mail] resend error:", error);
      return { ok: false, error: error.message || "邮件发送失败" };
    }
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "邮件发送失败";
    console.warn("[mail] send failed:", msg);
    return { ok: false, error: msg };
  }
}

export async function sendVerifyEmail(to: string, rawToken: string): Promise<{ ok: boolean; error?: string }> {
  const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3002").replace(
    /\/$/,
    ""
  );
  const link = `${appUrl}/api/auth/verify?token=${encodeURIComponent(rawToken)}`;
  return sendMail({
    to,
    subject: "验证你的 AlphaScan 邮箱",
    fallbackLog: `verify link: ${link}`,
    html: `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#12120f;">
        <h2 style="margin:0 0 12px;">验证邮箱</h2>
        <p style="margin:0 0 20px;line-height:1.5;">点击下方按钮完成 AlphaScan 账号验证。链接 24 小时内有效。</p>
        <a href="${link}" style="display:inline-block;background:#cdfa00;color:#12120f;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:999px;border:1.5px solid #12120f;">
          验证邮箱
        </a>
        <p style="margin:20px 0 0;font-size:12px;color:#666;line-height:1.5;">如果按钮无法点击，请复制此链接到浏览器：<br/>${link}</p>
      </div>
    `,
  });
}

export async function sendResetCodeEmail(to: string, code: string): Promise<{ ok: boolean; error?: string }> {
  return sendMail({
    to,
    subject: "AlphaScan 密码重置验证码",
    fallbackLog: `reset code for ${to}: ${code}`,
    html: `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#12120f;">
        <h2 style="margin:0 0 12px;">重置密码</h2>
        <p style="margin:0 0 16px;line-height:1.5;">你的验证码是：</p>
        <p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:0 0 16px;">${code}</p>
        <p style="margin:0;font-size:13px;color:#666;line-height:1.5;">10 分钟内有效。如非本人操作，请忽略此邮件。</p>
      </div>
    `,
  });
}
