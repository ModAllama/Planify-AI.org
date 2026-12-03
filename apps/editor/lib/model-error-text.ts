// Friendly reason for a failed model call (agent-dev-61). Takes the attempt list the chat route returns and gives one
// short bilingual line. The raw status codes and provider text stay in the console, never in the chat.
export type AttemptLike = { reason?: string }

const TEXT: Record<string, { ar: string; en: string }> = {
  auth: { ar: 'مفتاح الموديل ناقص أو غير صحيح. راجع ملف .env.local.', en: 'The model key is missing or wrong. Check .env.local.' },
  rate_limited: { ar: 'الموديلات المجانية مشغولة الآن (حد الطلبات). انتظر دقيقة ثم حاول.', en: 'The free models are busy right now (rate limit). Wait a minute and try again.' },
  bad_model: { ar: 'اسم الموديل غير متاح عند المزود. اختر موديلًا آخر من الإعدادات.', en: 'The provider does not have that model. Pick another model in settings.' },
  invalid_plan: { ar: 'ردّ الموديل بشكل غير مفهوم. حاول مرة أخرى أو اختر موديلًا آخر.', en: 'The model answered in a way Sanad could not use. Try again or pick another model.' },
  network: { ar: 'تعذر الوصول إلى مزود الموديل. تحقق من الاتصال.', en: 'Could not reach the model provider. Check the connection.' },
  server_error: { ar: 'مزود الموديل يواجه عطلًا مؤقتًا.', en: 'The model provider has a temporary problem.' },
  empty_reply: { ar: 'لم يردّ الموديل بشيء. حاول مرة أخرى.', en: 'The model sent an empty answer. Try again.' },
}

/** the reason of the last failed attempt (the last fallback tried), or null when nothing useful is known */
export function whyModelFailed(attempts: AttemptLike[] | undefined | null, ar: boolean): string | null {
  const failed = (attempts ?? []).filter((a) => a.reason && a.reason !== 'ok')
  const last = failed[failed.length - 1]?.reason
  const t = last ? TEXT[last] : undefined
  return t ? (ar ? t.ar : t.en) : null
}
