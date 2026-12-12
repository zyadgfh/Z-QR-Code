'use strict';

/**
 * محوّل «معطّل» — يُستخدم في التطوير والاختبار بلا مفاتيح مزوّد، أو عند
 * AI_PROVIDER=noop. يفشل برسالة عربية واضحة بدل محاولة نداء شبكة.
 */

const { HttpError } = require('../../lib/errors');

const NAME = 'noop';
const API_BASE = null;
const CAPABILITIES = { text: false, vision: false, image: false };

function disabled() {
  throw new HttpError(503, 'AI_DISABLED', 'ميزات الذكاء الاصطناعي متوقفة على السيرفر ده (AI_PROVIDER=noop)');
}

async function generateContent() {
  disabled();
}

async function generateImage() {
  disabled();
}

async function chatCompletion() {
  disabled();
}

module.exports = { NAME, API_BASE, CAPABILITIES, generateContent, generateImage, chatCompletion };
