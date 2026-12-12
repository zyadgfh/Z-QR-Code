'use strict';

/**
 * إعدادات طبقة الذكاء الاصطناعي — أسماء النماذج الافتراضية في مكان واحد.
 * تغيير النموذج لا يحتاج لمس أي كود آخر: إما هنا، أو عبر متغيرات البيئة
 * (GEMINI_MODEL / GEMINI_IMAGE_MODEL / GROQ_MODEL).
 */

const DEFAULT_TEXT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

module.exports = { DEFAULT_TEXT_MODEL, DEFAULT_IMAGE_MODEL, DEFAULT_GROQ_MODEL };
