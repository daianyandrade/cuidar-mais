import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { acknowledgeReminderUnderstanding, addAppointment, addDoseSelfReport, addFamilyContact, addMedication, addPresentationExamples, addSimulationCallEvent, addSimulationCallRecord, calculateSchedule, confirmReminder, createDemoState, getNextScheduledReminder, getReminderCount, updateCallRecipient, updateMedication, updateReferenceUbs } from '../demo-state.js';
import { fetchCuiabaPublicHealthUnits, normalizeCnesUnit } from '../api/cuiaba-units.js';
import { createMenuReading, createVoiceResponse, familyCallQuestion, findSpokenFamilyContacts, identifyVoiceCommand, isReminderUnderstood, normalizeText } from '../voice-assistant.js';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const script = await readFile(new URL('../app.js', import.meta.url), 'utf8');

test('a página inicial apresenta o cartão prioritário de medicamentos', () => {
  assert.match(html, /id="medicine-title">Medicamentos</);
  assert.match(html, /Foco principal/);
});

test('a página inicial segue o modelo de cartões largos com voz em destaque', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(html, /class="profile-avatar"/);
  assert.match(html, /Olá, Dona Maria!/);
  assert.match(html, /shortcut-card blue/);
  assert.match(html, /shortcut-card orange/);
  assert.match(html, /shortcut-card purple/);
  assert.match(html, /id="home-voice-menu"/);
  assert.match(html, /Falar com o/);
  assert.match(html, /home-summary-grid/);
  assert.match(html, /appointment-summary-card/);
  assert.match(html, /data-open-medicine-finder class="shortcut-card purple"/);
  assert.match(styles, /#home-view > \.shortcut-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/s);
  assert.match(styles, /\.app-view \.view-heading\s*\{[^}]*linear-gradient/s);
});

test('a página apresenta avisos de demonstração e segurança', () => {
  assert.match(html, /dados de demonstração/i);
  assert.match(html, /não substitui orientação profissional/i);
});

test('a configuração de ligação fica na área da família e informa o estado das chamadas', () => {
  const family = html.slice(html.indexOf('id="family-view"'));
  assert.match(family, /id="call-settings-title">Lembrete por ligação/);
  assert.match(family, /id="call-recipient-form"/);
  assert.match(family, /Telefone com DDD/);
  assert.match(family, /Ligações automáticas indisponíveis/);
  assert.doesNotMatch(html, /phone-proposal/);
});

test('o contato de ligação é validado, preservado e mantido separado dos contatos familiares', () => {
  const initial = createDemoState();
  const updated = updateCallRecipient(initial, { name: ' Maria ', phone: ' (65) 99999-1234 ' });
  assert.deepEqual(updated.callRecipient, { name: 'Maria', phone: '(65) 99999-1234' });
  assert.equal(initial.callRecipient, null);
  assert.deepEqual(updated.familyContacts, initial.familyContacts);
  assert.deepEqual(JSON.parse(JSON.stringify(updated)).callRecipient, updated.callRecipient);
  assert.deepEqual(updateCallRecipient(updated, { name: 'Ana', phone: '+55 65 3333-1234' }).callRecipient, { name: 'Ana', phone: '+55 65 3333-1234' });
  assert.throws(() => updateCallRecipient(updated, { name: '', phone: '(65) 99999-1234' }), /nome/);
  assert.throws(() => updateCallRecipient(updated, { name: 'Maria', phone: '123' }), /telefone/i);
  assert.throws(() => updateCallRecipient(updated, { name: 'Maria', phone: '1234567890abc' }), /telefone/i);
});

test('o formulário salva o contato no aparelho sem substituir dados existentes', () => {
  const source = script.slice(script.indexOf("callRecipientForm.addEventListener('submit'"), script.indexOf("ubsForm.addEventListener('submit'"));
  let submit;
  let stored;
  const form = { addEventListener: (_event, handler) => { submit = handler; }, closest: () => ({ open: true }) };
  const initial = createDemoState();
  const context = {
    callRecipientForm: form, callRecipientMessage: { hidden: true }, state: initial, updateCallRecipient,
    FormData: class { get(key) { return { name: 'Maria', phone: '(65) 99999-1234' }[key]; } },
    localStorage: { setItem: (_key, value) => { stored = value; } }, DEMO_STORAGE_KEY: 'test',
    renderCallRecipient() {}, showToast() {}
  };
  runInNewContext(source, context);
  submit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(stored).callRecipient, { name: 'Maria', phone: '(65) 99999-1234' });
  assert.deepEqual(JSON.parse(stored).appointments, initial.appointments);
});

test('os recursos básicos de acessibilidade possuem controles', () => {
  assert.match(html, /data-font-toggle/);
  assert.match(html, /data-read-page/);
  assert.match(script, /speechSynthesis/);
});

test('a permissão do microfone só é solicitada em contexto seguro e o áudio é liberado', async () => {
  const source = script.slice(script.indexOf('async function requestMicrophoneAccess()'), script.indexOf('async function startAssistantVoiceRecognition('));
  let requests = 0;
  let stopped = 0;
  const context = { window: { isSecureContext: false }, navigator: { mediaDevices: {
    getUserMedia: async () => { requests++; return { getTracks: () => [{ stop: () => { stopped++; } }] }; }
  } } };
  const request = runInNewContext(`${source}; requestMicrophoneAccess`, context);
  await assert.rejects(request(), /https/);
  assert.equal(requests, 0);
  context.window.isSecureContext = true;
  await request();
  assert.equal(requests, 1);
  assert.equal(stopped, 1);
  context.navigator.mediaDevices.getUserMedia = async () => { throw { name: 'NotAllowedError' }; };
  await assert.rejects(request(), /bloqueado/);
});

test('o menu oferece comando de voz com retorno visual e mantém a navegação por botões', () => {
  assert.match(html, /id="voice-menu-toggle"/);
  assert.match(html, /id="voice-menu-status"/);
  assert.match(script, /function menuDestinationFor/);
  assert.match(script, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(script, /recognition\.continuous = false/);
  assert.match(script, /Ouvindo: diga “Início”, “Medicamentos”, “Consultas”, “Família”, “Encontrar medicamentos” ou “Ligar para os Bombeiros”/);
  assert.match(script, /Microfone não autorizado\. Use os botões do menu/);
  assert.match(script, /showView\(destination\)/);
  assert.match(html, /data-view="medications"/);
});

test('o assistente de voz consulta os dados demonstrativos e prepara respostas faladas', () => {
  const state = createDemoState(new Date(2026, 10, 21, 9));
  const now = new Date(2026, 10, 21, 9, 0, 0);
  assert.equal(identifyVoiceCommand('Quais medicamentos eu tomo?'), 'medications');
  assert.equal(identifyVoiceCommand('Quando é minha próxima consulta?'), 'next-consultation');
  assert.equal(identifyVoiceCommand('Quais exames tenho?'), 'exams');
  assert.equal(identifyVoiceCommand('Qual é minha UBS?'), 'ubs');
  assert.equal(identifyVoiceCommand('Quero ligar para meu posto de saúde'), 'ubs-call');
  assert.equal(identifyVoiceCommand('Ligar para os Bombeiros'), 'emergency-call');
  const medications = createVoiceResponse(state, 'medications', { now });
  assert.match(medications.text, /Losartana, 50 mg/);
  assert.match(medications.text, /Omeprazol, 20 mg/);
  const nextAppointment = createVoiceResponse(state, 'next-appointment', { now });
  assert.match(nextAppointment.text, /cardiologia/);
  assert.match(nextAppointment.text, /3 de dezembro de 2026/);
  const exams = createVoiceResponse(state, 'exams', { now });
  assert.match(exams.text, /exame de sangue/);
  const ubs = createVoiceResponse(state, 'ubs', { now });
  assert.match(ubs.text, /USF Parque Cuiabá/);
  assert.match(ubs.text, /3318-6256/);
  const contacts = createMenuReading(state, 'family', { now });
  assert.match(contacts.text, /Ana, Filha, telefone não cadastrado/);
  const expiredAgenda = createVoiceResponse(state, 'agenda', { now: new Date(2027, 0, 1, 9, 0, 0) });
  assert.match(expiredAgenda.text, /não tem consultas ou exames marcados/);
});

test('o pedido de ligação pergunta os contatos e abre o discador para a pessoa escolhida', () => {
  const source = script.slice(script.indexOf('function handleAssistantTranscript('), script.indexOf('async function requestMicrophoneAccess('));
  const contacts = [{ name: 'Daiane', phone: '(65) 99999-1111' }, { name: 'Ana', phone: '(65) 99999-2222' }];
  const spoken = [];
  const context = {
    state: { familyContacts: contacts }, pendingAssistantAction: null, identifyVoiceCommand, normalizeText,
    familyCallQuestion, findSpokenFamilyContacts, window: { location: { href: '' } }, voiceAssistantCallLink: { hidden: true },
    speakAssistantResponse: (answer, options) => spoken.push({ ...answer, ...options }),
    showAssistantResponse: (answer) => spoken.push(answer), setVoiceMenuStatus() {},
    createVoiceResponse, getUpcomingReminder: () => null
  };
  const handle = runInNewContext(`${source}; handleAssistantTranscript`, context);
  handle('quero ligar');
  assert.equal(spoken[0].text, 'Para quem você quer ligar? Daiane ou Ana?');
  assert.equal(spoken[0].listenAfter, true);
  assert.equal(context.window.location.href, '');
  handle('quero falar com Ana', { confirmationOnly: true });
  assert.equal(context.window.location.href, 'tel:65999992222');
  assert.equal(context.voiceAssistantCallLink.href, 'tel:65999992222');
  assert.equal(context.voiceAssistantCallLink.hidden, false);
  assert.equal(context.pendingAssistantAction, null);
});

test('comandos de emergência escolhem o serviço e respeitam negativas', () => {
  for (const phrase of ['Ligar para emergência', 'ligue para os Bombeiros', 'ligar para o 193', 'ligar para cento e noventa e três', 'preciso de socorro', 'não sei o que fazer, ligue para emergência']) {
    assert.equal(identifyVoiceCommand(phrase), 'emergency-call', phrase);
  }
  for (const phrase of ['ligar para o SAMU', 'discar 192', 'ligar para cento e noventa e dois']) {
    assert.equal(identifyVoiceCommand(phrase), 'samu-call', phrase);
  }
  for (const phrase of ['não ligue para os bombeiros', 'não ligar para emergência', 'não ligue para o SAMU', 'não quero ligar para emergência']) {
    assert.equal(identifyVoiceCommand(phrase), 'cancel-call', phrase);
  }
  assert.equal(createVoiceResponse({}, 'emergency-call').emergencyNumber, '193');
  assert.equal(createVoiceResponse({}, 'samu-call').emergencyNumber, '192');
});

test('emergência por voz tem prioridade mesmo aguardando familiar ou UBS', () => {
  const source = script.slice(script.indexOf('function handleAssistantTranscript('), script.indexOf('async function requestMicrophoneAccess('));
  for (const pending of [null, 'family-call', 'ubs-call']) {
    for (const [phrase, number] of [['ligar para emergência', '193'], ['ligar para o SAMU', '192']]) {
      const dialed = [];
      const link = { hidden: true };
      const context = {
        state: { familyContacts: [{ name: 'Ana', phone: '1234' }] }, pendingAssistantAction: pending,
        identifyVoiceCommand, createVoiceResponse, normalizeText, familyCallQuestion, findSpokenFamilyContacts,
        voiceAssistantCallLink: link, showAssistantResponse() {}, setVoiceMenuStatus() {},
        openEmergencyDialer: (value) => dialed.push(value), speakAssistantResponse() {}
      };
      const handle = runInNewContext(`${source}; handleAssistantTranscript`, context);
      handle(phrase, { confirmationOnly: true });
      assert.deepEqual(dialed, [number]);
      assert.equal(link.href, `tel:${number}`);
      assert.equal(link.hidden, false);
      assert.equal(context.pendingAssistantAction, null);
    }
  }
});

test('negativa ao escolher um familiar cancela a ligação', () => {
  const source = script.slice(script.indexOf('function handleAssistantTranscript('), script.indexOf('async function requestMicrophoneAccess('));
  const messages = [];
  const context = { state: { familyContacts: [{ name: 'Ana', phone: '1234' }] }, pendingAssistantAction: 'family-call',
    identifyVoiceCommand, normalizeText, familyCallQuestion, findSpokenFamilyContacts,
    speakAssistantResponse: (answer) => messages.push(answer.text), window: { location: { href: '' } } };
  const handle = runInNewContext(`${source}; handleAssistantTranscript`, context);
  handle('não ligue para Ana', { confirmationOnly: true });
  assert.equal(context.window.location.href, '');
  assert.equal(context.pendingAssistantAction, null);
  assert.match(messages[0], /cancelada/);
});

test('a escolha por voz não liga para nome ambíguo ou contato sem telefone', () => {
  const source = script.slice(script.indexOf('function handleAssistantTranscript('), script.indexOf('async function requestMicrophoneAccess('));
  const spoken = [];
  const context = {
    state: { familyContacts: [{ name: 'Ana Silva', phone: '(65) 3333-1111' }, { name: 'Ana Souza', phone: '' }] },
    pendingAssistantAction: null, identifyVoiceCommand, normalizeText, familyCallQuestion, findSpokenFamilyContacts,
    window: { location: { href: '' } }, speakAssistantResponse: (answer) => spoken.push(answer.text),
    showAssistantResponse() {}, setVoiceMenuStatus() {}, createVoiceResponse, getUpcomingReminder: () => null
  };
  const handle = runInNewContext(`${source}; handleAssistantTranscript`, context);
  handle('quero ligar');
  handle('Ana', { confirmationOnly: true });
  assert.equal(context.window.location.href, '');
  assert.equal(context.pendingAssistantAction, 'family-call');
  assert.match(spoken.at(-1), /não consegui identificar/i);
  handle('Ana Souza', { confirmationOnly: true });
  assert.equal(context.window.location.href, '');
  assert.match(spoken.at(-1), /não tem telefone cadastrado/i);
  assert.equal(context.pendingAssistantAction, null);
  context.state.familyContacts = [];
  handle('quero ligar');
  assert.match(spoken.at(-1), /não tem contatos cadastrados/i);
  assert.equal(context.pendingAssistantAction, null);
});

test('a escuta do nome aguarda o encerramento anterior e tenta novamente após silêncio', async () => {
  const source = script.slice(script.indexOf('async function startAssistantVoiceRecognition('), script.indexOf('function readAssistantSection('));
  const recognitions = [];
  const timers = new Map();
  let timerId = 0;
  let permissionRequests = 0;
  const handled = [];
  const context = {
    callSimulation: { hidden: true }, pendingAssistantAction: 'family-call', assistantSpeechSequence: 0,
    assistantSpeechMonitor: null, assistantPermissionPending: false, assistantMicrophoneReady: false,
    assistantVoiceRecognition: null, assistantRecognitionCompletionTimer: null, assistantFollowupRetryTimer: null,
    window: { SpeechRecognition: class {
      constructor() { recognitions.push(this); }
      start() { this.onstart(); }
      stop() {}
    }, clearInterval() {}, clearTimeout(id) { timers.delete(id); }, setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; } },
    requestMicrophoneAccess: async () => { permissionRequests++; },
    stopAssistantVoiceRecognition() {}, setAssistantListening() {}, setVoiceMenuStatus() {}, showAssistantResponse() {},
    handleAssistantTranscript: (text) => handled.push(text)
  };
  const start = runInNewContext(`${source}; startAssistantVoiceRecognition`, context);
  await start({ confirmationOnly: true });
  recognitions[0].onerror({ error: 'no-speech' });
  assert.equal(timers.size, 1);
  const retry = [...timers.values()][0];
  timers.clear();
  retry();
  await Promise.resolve();
  assert.equal(recognitions.length, 2);
  assert.equal(permissionRequests, 1);
  recognitions[1].onresult({ resultIndex: 0, results: [[{ transcript: 'Ana' }]] });
  assert.equal(handled.length, 0);
  recognitions[1].onend();
  assert.deepEqual(handled, ['Ana']);
  recognitions[1].onend();
  assert.deepEqual(handled, ['Ana']);
});

test('os controles de ouvir e a resposta visível usam o mesmo assistente de voz', () => {
  assert.match(html, /id="voice-assistant-response"/);
  assert.match(html, /id="voice-assistant-message"/);
  assert.match(html, /data-assistant-read="medications"/);
  assert.match(html, /data-assistant-read="consultations"/);
  assert.match(html, /data-assistant-read="family"/);
  assert.match(html, /data-assistant-read="ubs"/);
  assert.match(html, /id="ubs-form"/);
  assert.match(html, /id="ubs-call-link"/);
  assert.match(script, /createVoiceResponse/);
  assert.match(script, /createMenuReading/);
  assert.match(script, /startAssistantVoiceRecognition/);
  assert.match(script, /new SpeechSynthesisUtterance\(chunks\[chunkIndex\+\+\]\)/);
  assert.match(script, /requiresCallConfirmation/);
  assert.match(script, /openEmergencyDialer/);
  assert.match(script, /window\.location\.href = href/);
});

test('as respostas de agenda usam linguagem natural e mantêm os dados cadastrados', () => {
  const now = new Date(2026, 10, 20, 9);
  const state = { medications: [], familyContacts: [], appointments: [
    { type: 'Exame', title: 'Exame de sangue', date: '2026-11-28', time: '07:00', location: 'Laboratório demonstrativo', notes: 'Levar pedido' },
    { type: 'Consulta', title: 'Consulta de cardiologia', date: '2026-11-30', time: '14:00', location: 'Clínica Central' },
    { type: 'Consulta', title: 'Consulta com neurologista', date: '2026-12-01', time: '20:15', location: 'Hospital' }
  ] };
  const exam = createVoiceResponse(state, 'exams', { now }).text;
  assert.match(exam, /um exame de sangue, no dia 28 de novembro de 2026, às 7 da manhã, em Laboratório demonstrativo/);
  assert.match(exam, /Levar pedido/);
  assert.doesNotMatch(exam, /Exame:|exame de exame|0 minutos/i);
  const consultations = createVoiceResponse(state, 'consultations', { now }).text;
  assert.match(consultations, /2 consultas marcadas/);
  assert.match(consultations, /uma consulta de cardiologia.*2 da tarde/);
  assert.match(consultations, /uma consulta com neurologista.*8 e 15 da noite/);
  assert.doesNotMatch(consultations, /consulta de consulta|futuros são/i);
  assert.match(createVoiceResponse(state, identifyVoiceCommand('próxima consulta'), { now }).text, /cardiologia/);
  assert.doesNotMatch(createVoiceResponse(state, identifyVoiceCommand('próxima consulta'), { now }).text, /sangue/);
  assert.match(createVoiceResponse({ appointments: [] }, 'consultations', { now }).text, /nenhuma consulta marcada/);
});

test('medicamentos, UBS e família mantêm seus dados com horários e quantidades naturais', () => {
  const state = { appointments: [], medications: [
    { name: 'Teste', dosage: '10 mg', times: ['00:00', '13:01', '20:00'], notes: 'Conforme receita' }
  ], ubs: { name: 'UBS Centro', neighborhood: 'Centro', address: 'Rua A', phone: '1234' },
  familyContacts: [{ name: 'Ana', relationship: 'Filha', phone: '5678' }] };
  const medicine = createVoiceResponse(state, 'medications').text;
  assert.match(medicine, /um medicamento cadastrado/);
  assert.match(medicine, /12 da madrugada, 1 e 1 da tarde e 8 da noite/);
  assert.match(medicine, /10 mg.*Conforme receita/);
  assert.match(createVoiceResponse(state, 'ubs').text, /UBS Centro.*Centro.*Rua A.*1234/);
  assert.match(createVoiceResponse(state, 'family').text, /um contato cadastrado: Ana, Filha, telefone 5678/);
  state.familyContacts.push({ name: 'José', relationship: 'Filho', phone: '9876' });
  assert.match(createVoiceResponse(state, 'family').text, /2 contatos cadastrados/);
});

test('a janela fecha ao terminar a fala, mas permanece aberta em erro ou confirmação pendente', () => {
  const source = script.slice(script.indexOf('function speakAssistantResponse('), script.indexOf('function ubsPhoneHref()'));
  const spoken = [];
  const panel = { hidden: true, contains: () => false };
  let listening = false;
  let monitor = null;
  const context = {
    assistantSpeechSequence: 0, assistantSpeechMonitor: null, pendingAssistantAction: null, voiceAssistantResponse: panel,
    assistantReturnFocus: null, document: { activeElement: null },
    showAssistantResponse: () => { panel.hidden = false; }, setVoiceMenuStatus: () => {},
    startAssistantVoiceRecognition: () => { listening = true; },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    window: { setInterval(callback) { monitor = callback; return 1; }, clearInterval() { monitor = null; },
      speechSynthesis: { speaking: true, pending: false, cancel() {}, speak(speech) { spoken.push(speech); } } }
  };
  const speak = runInNewContext(`${source}; speakAssistantResponse`, context);
  speak({ text: 'Primeira resposta' });
  speak({ text: 'Resposta atual' });
  spoken[0].onend();
  assert.equal(panel.hidden, false);
  spoken[1].onend();
  assert.equal(panel.hidden, true);
  speak({ text: 'Erro de leitura' });
  spoken[2].onerror();
  assert.equal(panel.hidden, false);
  speak({ text: 'Confirma a ligação?', requiresCallConfirmation: true }, { listenAfter: true });
  spoken[3].onend();
  assert.equal(listening, true);
  assert.equal(panel.hidden, false);
  speak({ text: 'Resposta sem evento de término' });
  spoken[4].onstart();
  monitor();
  assert.equal(panel.hidden, false);
  context.window.speechSynthesis.speaking = false;
  monitor();
  assert.equal(panel.hidden, true);
  const longAnswer = Array(70).fill('exame').join(' ');
  speak({ text: longAnswer });
  assert.equal(panel.hidden, false);
  const firstLong = spoken.at(-1);
  firstLong.onend();
  assert.equal(panel.hidden, false);
  assert.notEqual(spoken.at(-1), firstLong);
  while (!panel.hidden) spoken.at(-1).onend();
  assert.equal(panel.hidden, true);
  assert.equal(spoken.slice(5).map((speech) => speech.text).join(' '), longAnswer);
  assert.match(html, /id="voice-assistant-close"[^>]*>Fechar mensagem/);
});

test('o aplicativo oferece a estrutura necessária para instalação web', async () => {
  const manifest = await readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8');
  const serviceWorker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(html, /rel="manifest"/);
  assert.match(html, /id="install-app"/);
  assert.match(html, /apple-touch-icon/);
  assert.match(manifest, /"name": "Cuidar\+"/);
  assert.match(manifest, /"short_name": "Cuidar\+"/);
  assert.match(manifest, /"display": "standalone"/);
  assert.match(manifest, /"start_url": "\/"/);
  assert.match(manifest, /"scope": "\/"/);
  assert.match(manifest, /"prefer_related_applications": false/);
  assert.match(serviceWorker, /addEventListener\('fetch'/);
  assert.match(script, /serviceWorker\.register\('\/sw\.js', \{ scope: '\/' \}\)/);
  assert.match(script, /beforeinstallprompt/);
  assert.match(script, /appinstalled/);
  assert.match(script, /isStandalone/);
  const buildScript = await readFile(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildScript, /'voice-assistant\.js'/);
});

test('o manifesto declara ícones PNG válidos para instalação Android', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  const expectedIcons = [
    { source: '../icons/icon-192.png', size: 192 },
    { source: '../icons/icon-512.png', size: 512 }
  ];
  for (const expected of expectedIcons) {
    const icon = manifest.icons.find((entry) => entry.src === `/${expected.source.replace('../', '')}` && entry.type === 'image/png');
    assert.ok(icon, `ícone ${expected.size}px deve estar no manifesto`);
    assert.equal(icon.sizes, `${expected.size}x${expected.size}`);
    const bytes = await readFile(new URL(expected.source, import.meta.url));
    assert.deepEqual([...bytes.subarray(1, 4)], [80, 78, 71]);
    assert.equal(bytes.readUInt32BE(16), expected.size);
    assert.equal(bytes.readUInt32BE(20), expected.size);
  }
});

test('a publicação Vercel evita que o service worker fique desatualizado', async () => {
  const vercelConfig = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(vercelConfig.framework, null);
  assert.equal(vercelConfig.outputDirectory, 'dist');
  const serviceWorkerHeaders = vercelConfig.headers.find((entry) => entry.source === '/sw.js');
  assert.ok(serviceWorkerHeaders);
  assert.match(serviceWorkerHeaders.headers[0].value, /no-cache/);
});

test('o medicamento demonstrativo pode ser cadastrado com horários', () => {
  const state = addMedication(createDemoState(), {
    name: 'Vitamina D', dosage: 'Conforme receita', times: ['18:00', '08:00'], notes: 'Dado fictício.'
  }, 'med-vitamina-demo');
  assert.equal(state.medications[0].name, 'Vitamina D');
  assert.deepEqual(state.medications[0].times, ['08:00', '18:00']);
  assert.equal(getReminderCount(state), 6);
});

test('a foto do medicamento é preservada na edição e pode ser removida', () => {
  const photo = 'data:image/jpeg;base64,YWJj';
  const values = { name: 'Teste', dosage: '10 mg', times: ['08:00'], photo };
  const added = addMedication(createDemoState(), values, 'med-foto');
  assert.equal(added.medications[0].photo, photo);
  const { photo: unused, ...withoutPhoto } = values;
  const edited = updateMedication(added, 'med-foto', withoutPhoto);
  assert.equal(edited.medications[0].photo, photo);
  const removed = updateMedication(edited, 'med-foto', { ...withoutPhoto, photo: '' });
  assert.equal(removed.medications[0].photo, '');
});

test('salvar somente a foto preserva a programação sem exigir novo cálculo', async () => {
  const snapshotSource = script.slice(script.indexOf('function medicationScheduleSnapshot('), script.indexOf('function startEditingMedication('));
  const submitSource = script.slice(script.indexOf("medicationForm.addEventListener('submit'"), script.indexOf("cancelEditButton.addEventListener('click'"));
  for (const missingFrequency of [false, true]) {
    const initial = createDemoState();
    const original = initial.medications.find((item) => item.id === 'med-sinvastatina-apresentacao');
    if (missingFrequency) { original.frequency = ''; original.intervalHours = ''; }
    const data = { name: original.name, dosage: original.dosage, times: original.times, startDate: original.startDate, endDate: original.endDate, notes: original.notes };
    let submit;
    let stored;
    let frequency = original.frequency;
    const button = { disabled: false };
    const form = { addEventListener: (_event, handler) => { submit = handler; }, querySelector: () => button };
    const context = {
      medicationForm: form, state: initial, editingMedicationId: original.id, editingScheduleSnapshot: null,
      calculatedTimes: [], firstTimeInput: { value: original.firstTime }, formMessage: { hidden: true },
      medicationPhotoInput: { files: [] }, existingMedicationPhoto: 'data:image/jpeg;base64,YWJj',
      getStoredFrequency: () => frequency, getStoredInterval: () => original.intervalHours,
      getActualInterval: () => original.intervalHours, selectedFirstDoseStatus: () => 'now',
      FormData: class { get(key) { return data[key]; } getAll(key) { return data[key]; } },
      document: { querySelector: () => ({ inert: false }) }, getMedication: (state, id) => state.medications.find((item) => item.id === id),
      updateMedication, addMedication, localStorage: { setItem: (_key, value) => { stored = JSON.parse(value); } }, DEMO_STORAGE_KEY: 'test',
      resetProgramming() {}, render() {}, showToast() {}
    };
    runInNewContext(`${snapshotSource}\n${submitSource}\neditingScheduleSnapshot = medicationScheduleSnapshot();`, context);
    await submit({ preventDefault() {} });
    const saved = stored.medications.find((item) => item.id === original.id);
    assert.equal(saved.photo, context.existingMedicationPhoto);
    for (const field of ['times', 'frequency', 'intervalHours', 'firstTime', 'firstDoseStatus']) assert.deepEqual(saved[field], original[field]);
    stored = undefined;
    frequency = '4';
    await submit({ preventDefault() {} });
    assert.equal(stored, undefined);
    assert.equal(context.formMessage.hidden, false);
  }
});

test('o cartão inicial mostra a foto do próximo medicamento e usa a cápsula quando não há foto', () => {
  const source = script.slice(script.indexOf('function renderHome()'), script.indexOf('  const appointment =', script.indexOf('function renderHome()'))) + '\n}';
  const image = { src: '', classList: { toggle(_name, enabled) { image.hasPhoto = enabled; } } };
  const elements = new Map([
    ['#medicine-title', {}], ['#home-view .medicine-card .card-kicker', {}],
    ['.medicine-icon-image', image], ['#home-reminder-details', {}], ['.focus-label', {}]
  ]);
  const medication = { name: 'Teste', dosage: '10 mg', photo: 'data:image/jpeg;base64,YWJj' };
  const context = {
    document: { querySelector: (selector) => elements.get(selector) },
    state: {}, getUpcomingReminder: () => ({ medicationId: 'med', time: '08:00' }),
    getMedication: () => medication, medicationPhotoSource: (item) => item?.photo || '',
    escapeHtml: String, reminderDayLabel: () => 'hoje'
  };
  const renderHome = runInNewContext(`${source}; renderHome`, context);
  renderHome();
  assert.equal(elements.get('#medicine-title').textContent, 'Teste');
  assert.equal(image.src, medication.photo);
  assert.equal(image.hasPhoto, true);
  medication.photo = '';
  renderHome();
  assert.equal(image.src, '/icons/capsule-realistic.png');
  assert.equal(image.hasPhoto, false);
});

test('o perfil inclui exemplos para apresentação e uma unidade de Cuiabá', () => {
  const state = createDemoState(new Date(2026, 10, 27));
  const losartana = state.medications.find((medication) => medication.id === 'med-losartana-demo');
  const omeprazol = state.medications.find((medication) => medication.id === 'med-omeprazol-demo');
  assert.deepEqual(losartana.times, ['08:00', '20:00']);
  assert.deepEqual(omeprazol.times, ['07:00']);
  assert.equal(state.appointments.filter((item) => item.type === 'Consulta').length, 3);
  assert.equal(state.appointments.filter((item) => item.type === 'Exame').length, 2);
  assert.ok(state.appointments.every((item) => item.date > '2026-12-01' && /fictício/i.test(item.notes)));
  assert.ok(state.appointments.every((item) => item.location.startsWith('UBS ')));
  assert.equal(state.ubs.name, 'USF Parque Cuiabá');
  assert.equal(state.ubs.phone, '(65) 3318-6256');
  assert.equal(state.familyContacts[0].phone, '');
});

test('a preparação preserva registros existentes e não duplica exemplos ao reabrir', () => {
  const existing = { medications: [{ id: 'med-pessoal', name: 'Registro existente' }],
    appointments: [{ id: 'consulta-pessoal', title: 'Registro existente' }],
    ubs: { name: 'Minha unidade', phone: '1234' }, history: [{ id: 'historico' }] };
  const prepared = addPresentationExamples(existing, new Date(2026, 10, 27));
  assert.equal(prepared.medications[0].name, 'Registro existente');
  assert.equal(prepared.appointments[0].title, 'Registro existente');
  assert.equal(prepared.ubs.name, 'Minha unidade');
  assert.deepEqual(prepared.history, existing.history);
  assert.deepEqual(addPresentationExamples(prepared, new Date(2026, 11, 1)), prepared);
  const oldDemo = addPresentationExamples({ medications: [], appointments: [], ubs: { name: 'UBS de Demonstração Cuidar+' } });
  assert.equal(oldDemo.ubs.name, 'USF Parque Cuiabá');
  const previous = { ...prepared, presentationExamplesVersion: 1,
    appointments: prepared.appointments.map((item) => item.id === 'appointment-cardiology-apresentacao' ? { ...item, date: '2026-11-28', notes: 'Observação preservada' } : item) };
  const rescheduled = addPresentationExamples(previous);
  const cardiology = rescheduled.appointments.find((item) => item.id === 'appointment-cardiology-apresentacao');
  assert.equal(cardiology.date, '2026-12-03');
  assert.equal(cardiology.notes, 'Observação preservada');
  assert.deepEqual(rescheduled.appointments[0], previous.appointments[0]);
  assert.equal(addPresentationExamples(rescheduled), rescheduled);
});

test('atualiza apenas os locais originais dos exemplos já salvos', () => {
  const saved = createDemoState();
  saved.presentationExamplesVersion = 2;
  saved.appointments[0].location = 'Local demonstrativo';
  saved.appointments[1].location = 'Laboratório demonstrativo';
  saved.appointments[2].location = 'Unidade escolhida pela pessoa';
  saved.appointments.push({ id: 'pessoal', location: 'Local demonstrativo' });
  const updated = addPresentationExamples(saved);
  assert.equal(updated.appointments[0].location, 'UBS Jardim Esperança');
  assert.equal(updated.appointments[1].location, 'UBS Vila das Flores');
  assert.equal(updated.appointments[2].location, 'Unidade escolhida pela pessoa');
  assert.equal(updated.appointments.at(-1).location, 'Local demonstrativo');
  assert.equal(addPresentationExamples(updated), updated);
});

test('o cadastro pode aguardar a primeira dose sem registrar um horário inventado', () => {
  const state = addMedication(createDemoState(), {
    name: 'Medicamento da receita', dosage: '10 mg', times: [], frequency: '2', intervalHours: '12', firstDoseStatus: 'not-taken'
  }, 'med-aguardando-dose');
  assert.equal(state.medications[0].firstDoseStatus, 'not-taken');
  assert.deepEqual(state.medications[0].times, []);
});

test('a programação automática calcula horários a partir do primeiro horário e intervalo', () => {
  assert.deepEqual(calculateSchedule('06:00', 8), ['06:00', '14:00', '22:00']);
  assert.deepEqual(calculateSchedule('06:00', 6), ['06:00', '12:00', '18:00', '00:00']);
});

test('a edição permite atualizar a programação sem alterar a dosagem por sugestão', () => {
  const initialState = createDemoState();
  const state = updateMedication(initialState, 'med-losartana-demo', {
    name: 'Losartana', dosage: '50 mg', times: ['07:00', '19:00'],
    intervalHours: '12', firstTime: '07:00', frequency: '2', automaticSchedule: true
  });
  assert.deepEqual(state.medications[0].times, ['07:00', '19:00']);
  assert.equal(state.medications[0].dosage, '50 mg');
});

test('a agenda demonstrativa possui consultas e exames e aceita novo compromisso', () => {
  const initialState = createDemoState();
  assert.equal(initialState.appointments.length, 5);
  const state = addAppointment(initialState, {
    type: 'Consulta', title: 'Clínica geral', date: '2026-11-30', time: '10:30', location: 'Local demonstrativo'
  }, 'appointment-clinic-demo');
  assert.equal(state.appointments.length, 6);
  assert.equal(state.appointments.at(-1).title, 'Clínica geral');
});

test('a página diferencia agenda de busca de atendimento demonstrativa', () => {
  assert.match(html, /Minha agenda/);
  assert.match(html, /Buscar atendimento/);
  assert.match(html, /não significa ter consulta disponível/i);
  assert.match(html, /Saúde da pessoa idosa/);
});

test('a família demonstrativa acompanha o idoso mediante autorização', () => {
  const initialState = createDemoState();
  assert.equal(initialState.familyContacts[0].name, 'Ana');
  const state = addFamilyContact(initialState, {
    name: 'João', relationship: 'Filho', phone: '(00) 00000-0000', authorized: true
  }, 'family-joao-demo');
  assert.equal(state.familyContacts.length, 2);
  assert.equal(state.familyContacts[1].authorized, true);
});

test('a UBS pode ser atualizada sem criar telefone fictício', () => {
  const state = updateReferenceUbs(createDemoState(), {
    name: 'UBS Exemplo', neighborhood: 'Bairro Exemplo', address: 'Rua Exemplo, 10', phone: ''
  });
  assert.equal(state.ubs.name, 'UBS Exemplo');
  assert.equal(state.ubs.phone, '');
});

test('a página preserva permissões familiares e evita duplicar ligações simuladas', () => {
  assert.match(html, /Permissões de acesso/);
  assert.doesNotMatch(html, /Testar ligação simulada/);
  assert.doesNotMatch(html, /Simular ligação para UBS/);
  assert.doesNotMatch(html, /Simular ligação para ACS/);
});

test('a família oferece ligação real para emergência sem simulação', () => {
  assert.match(html, /id="my-ubs-title">Minha UBS/);
  assert.match(html, /id="linked-family-title">Minha família/);
  assert.match(html, /id="emergency-title">Emergência/);
  assert.match(html, /Corpo de Bombeiros/);
  assert.match(html, /href="tel:193"/);
  assert.match(html, /Ligar para os Bombeiros/);
  assert.match(html, /capacidade deste dispositivo realizar chamadas/);
  assert.match(script, /return 'emergency-dial'/);
  assert.match(script, /'tel:192' : 'tel:193'/);
  assert.match(script, /Ligar para os Bombeiros/);
  assert.doesNotMatch(html, /Simular ligação para os Bombeiros/);
});

test('o cartão principal usa uma cápsula realista com fundo transparente', async () => {
  const capsule = await readFile(new URL('../icons/capsule-realistic.png', import.meta.url));
  assert.match(html, /src="\/icons\/capsule-realistic\.png"/);
  assert.deepEqual([...capsule.subarray(1, 4)], [80, 78, 71]);
  assert.ok(capsule.readUInt32BE(16) >= 512);
  assert.ok(capsule.readUInt32BE(20) >= 512);
});

test('a saudação usa o retrato realista da personagem demonstrativa', async () => {
  const avatar = await readFile(new URL('../icons/dona-maria-avatar-v1.png', import.meta.url));
  assert.match(html, /src="\/icons\/dona-maria-avatar-v1\.png"/);
  assert.deepEqual([...avatar.subarray(1, 4)], [80, 78, 71]);
  assert.ok(avatar.readUInt32BE(16) >= 512);
});

test('a ligação da Mostra é uma simulação registrada sem afirmar chamada real', () => {
  const state = addSimulationCallRecord(createDemoState(), { kind: 'medication', outcome: 'received', createdAt: '2026-11-18T14:00:00.000Z' });
  assert.equal(state.callHistory[0].demonstration, true);
  assert.equal(state.callHistory[0].outcome, 'received');
  assert.match(html, /Cuidar\+ — Simulação/);
  assert.match(html, />Atender</);
  assert.match(html, />Encerrar</);
  assert.doesNotMatch(html, /id="call-confirm-receipt"/);
  assert.match(script, /recordCallEvent\('reminder-understood'\)/);
});

test('informar que tomou é separado do recebimento do lembrete', () => {
  const state = addDoseSelfReport(createDemoState(), { medicationId: 'med-sinvastatina', reportedAt: '2026-11-18T08:05:00.000Z' });
  assert.equal(state.doseHistory[0].source, 'user-report');
  assert.equal(state.doseHistory[0].verified, false);
});

test('a confirmação por voz não registra dose como tomada', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.call-simulation\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(script, /closeCallSimulation\('call-ended'\)/);
  assert.match(script, /recordCallEvent\('reminder-understood'\)/);
  assert.doesNotMatch(script, /function confirmReminderUnderstanding\(\) \{[\s\S]{0,350}confirmReminder\(/);
});

test('a ligação demonstrativa registra apenas que o lembrete foi compreendido', () => {
  let state = createDemoState();
  state = addSimulationCallEvent(state, { kind: 'medication', event: 'reminder-understood', medicationId: 'med-losartana-demo', createdAt: '2026-11-18T08:02:00.000Z' });
  assert.equal(state.reminder.time, '08:00');
  assert.equal(state.reminder.status, 'pending');
  assert.equal(state.callHistory[0].event, 'reminder-understood');
  assert.equal(state.doseHistory.length, 0);
});

test('o próximo lembrete acompanha o horário real e avança após ser compreendido', () => {
  const now = new Date(2026, 10, 20, 13, 0, 0);
  const initialState = createDemoState();
  const first = getNextScheduledReminder(initialState, now);
  assert.deepEqual({ medicationId: first.medicationId, time: first.time, date: first.date }, {
    medicationId: 'med-losartana-demo', time: '20:00', date: '2026-11-20'
  });
  const state = acknowledgeReminderUnderstanding(initialState, first, '2026-11-20T13:01:00.000Z');
  const next = getNextScheduledReminder(state, now);
  assert.deepEqual({ medicationId: next.medicationId, time: next.time, date: next.date }, {
    medicationId: 'med-sinvastatina-apresentacao', time: '21:00', date: '2026-11-20'
  });
  const afterBoth = acknowledgeReminderUnderstanding(state, next, '2026-11-20T21:01:00.000Z');
  assert.equal(getNextScheduledReminder(afterBoth, now).medicationId, 'med-omeprazol-demo');
  const atTheSameMinute = getNextScheduledReminder(initialState, new Date(2026, 10, 20, 20, 0, 30));
  assert.deepEqual({ medicationId: atTheSameMinute.medicationId, time: atTheSameMinute.time }, {
    medicationId: 'med-losartana-demo', time: '20:00'
  });
  const afterLosartana = acknowledgeReminderUnderstanding(initialState, atTheSameMinute, '2026-11-20T20:00:35.000Z');
  assert.equal(getNextScheduledReminder(afterLosartana, new Date(2026, 10, 20, 20, 0, 40)).medicationId, 'med-sinvastatina-apresentacao');
  assert.equal(state.doseHistory.length, 0);
  assert.equal(state.reminder.status, 'pending');
});

test('a simulação faz uma pergunta curta e encerra após confirmação por voz', () => {
  assert.match(script, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(script, /MAX_QUESTION_REPETITIONS = 1/);
  assert.match(script, /Você entendeu o lembrete\?/);
  assert.match(script, /isReminderUnderstood\(transcript\)/);
  assert.match(script, /Tudo bem\. Agradecemos pela confirmação\. Cuide-se e até logo!/);
  assert.match(script, /Ouvindo…/);
  assert.match(script, /not-allowed/);
  assert.match(script, /data-call-appointment/);
  assert.match(script, /getNextScheduledReminder\(state, new Date\(\)\)/);
  assert.match(script, /acknowledgeReminderUnderstanding\(state, activeCallReminder\)/);
  assert.match(script, /window\.setInterval\(refreshUpcomingReminder, 30000\)/);
  assert.match(html, /id="call-listening-status"/);
  assert.match(html, /id="confirm-simulated-call"[^>]*hidden>Sim, entendi/);
  assert.match(html, /Histórico de ligações demonstrativas/);
  assert.doesNotMatch(html, /id="call-postpone-time"/);
});

test('a confirmação de lembrete aceita respostas naturais sem aceitar negativas', () => {
  for (const phrase of ['sim', 'Sim, eu entendi!', 'Entendi sim', 'Sim senhora', 'entendi']) {
    assert.equal(isReminderUnderstood(phrase), true, phrase);
  }
  for (const phrase of ['não', 'não entendi', 'sim, mas não entendi', 'entendi nada', 'assim', '']) {
    assert.equal(isReminderUnderstood(phrase), false, phrase);
  }
});

test('voz e toque registram a compreensão uma única vez, sem registrar dose tomada', () => {
  const source = script.slice(script.indexOf('function confirmReminderUnderstanding()'), script.indexOf('function startVoiceRecognition()'));
  for (const viaVoice of [true, false]) {
    const events = [];
    const context = {
      isReminderCall: () => true, callAnswered: true, callConfirmationDone: false,
      confirmSimulatedCallButton: { hidden: false }, stopVoiceRecognition() {},
      activeCallKind: 'medication', activeCallReminder: { medicationId: 'med', time: '08:00', date: '2026-12-01' },
      state: { reminderAcknowledgements: [], doseHistory: [] },
      acknowledgeReminderUnderstanding, saveState() {}, render() {},
      recordCallEvent: (event) => events.push(event), speakCallText() {}, closeCallSimulation() {},
      isReminderUnderstood, retryVoiceRecognition: () => events.push('retry')
    };
    const actions = runInNewContext(`${source}; ({ confirmReminderUnderstanding, handleVoiceResponse })`, context);
    actions.handleVoiceResponse('não entendi');
    assert.deepEqual(events, ['retry']);
    if (viaVoice) actions.handleVoiceResponse('sim, eu entendi');
    else actions.confirmReminderUnderstanding();
    actions.confirmReminderUnderstanding();
    assert.deepEqual(events, ['retry', 'reminder-understood']);
    assert.equal(context.state.reminderAcknowledgements.length, 1);
    assert.equal(context.state.doseHistory.length, 0);
    assert.equal(context.confirmSimulatedCallButton.hidden, true);
  }
});

test('consultas e exames permanece centrado na agenda e a busca fica disponível na família', () => {
  assert.match(html, /Próximos agendamentos/);
  assert.match(html, /Encontrar atendimento próximo/);
  assert.match(html, /Ver exemplos de atendimento/);
});

test('a busca de medicamentos mantém as unidades públicas no Cuidar+ e separa a consulta de estoque oficial', () => {
  assert.match(html, /Medicamentos perto de você/);
  assert.match(html, /id="finder-search"/);
  assert.match(html, /estoque-farmacias-cuiaba\.web\.app/);
  assert.match(html, /Consultar estoque oficial/);
  assert.match(html, /Esta busca não consulta o estoque municipal/);
  assert.match(script, /focusMedicineFinder/);
  assert.match(script, /fetch\('\/api\/cuiaba-units'/);
  assert.match(html, /Unidades perto de mim/);
  assert.match(html, /até 10 km/);
  assert.match(script, /FINDER_RADIUS_KM = 10/);
  assert.match(script, /navigator\.geolocation/);
  assert.doesNotMatch(html, /finder-use-location/);
});

test('a busca de unidades abre em uma tela própria, separada da lista de medicamentos', () => {
  assert.match(html, /id="medications-view" class="app-view"[^>]*hidden/);
  assert.match(html, /id="finder-view" class="app-view"/);
  const views = [...html.matchAll(/<section id="(?:medications|finder|consultations|family)-view" class="app-view"[\s\S]*?<\/div>/g)];
  assert.equal(views.length, 4);
  for (const [heading] of views) {
    assert.match(heading, /class="back-button" type="button" data-view="home"><svg[^>]*aria-hidden="true"[\s\S]*?Voltar ao início<\/button>/);
  }
  assert.match(html, /class="bottom-nav"/);
  for (const view of ['home', 'consultations', 'family', 'profile']) assert.match(html, new RegExp(`data-nav="${view}"`));
  assert.match(script, /const finderView = document\.querySelector\('#finder-view'\)/);
  assert.match(script, /showView\('finder'\)/);
});

test('as telas ocultas não ocupam espaço abaixo da tela ativa', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(script, /showView\('home'\)/);
});

test('os medicamentos cadastrados oferecem botões grandes para encontrar unidades e editar a programação', async () => {
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(script, /medication-item-actions/);
  assert.match(script, />Encontrar unidades</);
  assert.match(script, />Editar programação e foto</);
  assert.match(styles, /\.medication-list-action\s*\{[^}]*min-height:\s*48px/s);
});

test('a integração normaliza somente campos oficiais do CNES e preserva a atualização do cadastro', async () => {
  const record = {
    codigo_cnes: '1234567', nome_fantasia: 'UNIDADE TESTE', endereco_estabelecimento: 'Rua Exemplo',
    numero_estabelecimento: '20', bairro_estabelecimento: 'Centro', codigo_cep_estabelecimento: '78000000',
    numero_telefone_estabelecimento: '6530000000', latitude_estabelecimento_decimo_grau: '-15.60',
    longitude_estabelecimento_decimo_grau: '-56.10', data_atualizacao: '2026-03-03'
  };
  const normalized = normalizeCnesUnit(record, { code: '2', label: 'Unidade básica de saúde' });
  assert.equal(normalized.name, 'UNIDADE TESTE');
  assert.equal(normalized.phone, '6530000000');
  assert.deepEqual(normalized.coordinates, { latitude: -15.6, longitude: -56.1 });
  assert.equal(normalized.updatedAt, '2026-03-03');
  assert.equal('stock' in normalized, false);

  const urls = [];
  const units = await fetchCuiabaPublicHealthUnits(async (url) => {
    urls.push(url.toString());
    return { ok: true, json: async () => ({ estabelecimentos: [record] }) };
  });
  assert.equal(units.length, 1);
  assert.ok(urls.every((url) => url.includes('codigo_municipio=510340')));
});

test('confirmar um lembrete registra recebimento, sem registrar medicamento ingerido', () => {
  const state = confirmReminder(createDemoState(), '2026-11-18T08:05:00.000Z');
  assert.equal(state.reminder.status, 'confirmed');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].status, 'confirmed');
});
