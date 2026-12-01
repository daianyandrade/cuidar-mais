function normalizeText(value = '') {
  return String(value)
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isReminderUnderstood(transcript) {
  const words = normalizeText(transcript);
  if (/\b(nao|nunca|nada|nem)\b/.test(words)) return false;
  return /\b(sim|entendi)\b/.test(words);
}

function formatTime(time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) return String(time || 'horário não informado');
  const [hour, minute] = time.split(':').map(Number);
  const period = hour < 5 ? 'da madrugada' : hour < 12 ? 'da manhã' : hour < 18 ? 'da tarde' : 'da noite';
  const displayHour = hour % 12 || 12;
  const minutes = minute ? ` e ${minute}` : '';
  return `${displayHour}${minutes} ${period}`;
}

function formatTimes(times = []) {
  const values = times.map(formatTime);
  if (!values.length) return 'horário não informado';
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} e ${values[1]}`;
  return `${values.slice(0, -1).join(', ')} e ${values.at(-1)}`;
}

function formatDate(dateValue) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateValue))) return 'data não informada';
  const [year, month, day] = String(dateValue).split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  if (Number.isNaN(date.getTime())) return 'data não informada';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(date);
}

function appointmentMoment(appointment) {
  return new Date(`${appointment.date}T${appointment.time || '00:00'}:00`);
}

function futureAppointments(state, now = new Date()) {
  return [...(state.appointments ?? [])]
    .filter((appointment) => {
      const moment = appointmentMoment(appointment);
      return !Number.isNaN(moment.getTime()) && moment.getTime() >= now.getTime();
    })
    .sort((first, second) => appointmentMoment(first) - appointmentMoment(second));
}

function appointmentSentence(appointment) {
  const type = normalizeText(appointment.type) === 'exame' ? 'exame' : 'consulta';
  const rawTitle = String(appointment.title || '').trim();
  const detail = rawTitle.replace(new RegExp(`^${type}\\b`, 'i'), '').trim();
  const lowered = detail ? detail[0].toLocaleLowerCase('pt-BR') + detail.slice(1) : '';
  const description = lowered ? ` ${/^(de|do|da|com|para)\b/i.test(lowered) ? '' : 'de '}${lowered}` : '';
  const location = appointment.location ? `, em ${appointment.location}` : '';
  const notes = appointment.notes ? ` Observações: ${String(appointment.notes).trim().replace(/[.!?]+$/, '')}.` : '';
  return `um${type === 'consulta' ? 'a' : ''} ${type}${description}, no dia ${formatDate(appointment.date)}, às ${formatTime(appointment.time)}${location}.${notes}`;
}

function medicationSentence(medication) {
  const name = medication.name || 'Medicamento';
  const dosage = medication.dosage ? `, ${medication.dosage}` : '';
  const times = medication.times ?? [];
  const schedule = times.length ? `, com lembrete${times.length === 1 ? '' : 's'} às ${formatTimes(times)}` : ', sem horário de lembrete cadastrado';
  const start = medication.startDate ? `, início em ${formatDate(medication.startDate)}` : '';
  const end = medication.endDate ? `, término em ${formatDate(medication.endDate)}` : '';
  const notes = medication.notes ? `. Observações: ${String(medication.notes).trim().replace(/[.!?]+$/, '')}` : '';
  return `${name}${dosage}${schedule}${start}${end}${notes}`;
}

function response(text, intent, options = {}) {
  return { text, intent, ...options };
}

export function identifyVoiceCommand(transcript) {
  const command = normalizeText(transcript);
  if (!command) return 'unknown';
  if (/\b(cancelar|cancela|desistir)\b/.test(command) || /\bnao\s+(?:(?:quero|pode|precisa|deve)\s+)?(?:ligar|ligue|telefonar|chamar|chame|acionar|acione|discar|disque)\b/.test(command)) return 'cancel-call';
  const callRequested = /\b(ligar|ligue|ligacao|telefonar|chamar|chame|chamada|acionar|acione|discar|disque)\b/.test(command);
  if (callRequested && (/\b(samu|192)\b/.test(command) || /\bcento e noventa e dois\b/.test(command))) return 'samu-call';
  if ((callRequested && (/\b(bombeiro|bombeiros|emergencia|socorro|193)\b/.test(command) || /\bcento e noventa e tres\b/.test(command))) || /^(emergencia|socorro|preciso de socorro)$/.test(command)) return 'emergency-call';
  if (/\bnao\b/.test(command)) return 'cancel-call';
  if (/\b(ligar|ligue|ligacao|telefonar|chamar|chame|chamada)\b/.test(command) && /\b(ubs|posto|unidade|saude)\b/.test(command)) return 'ubs-call';
  if (/\b(confirmar|confirma|sim|pode ligar)\b/.test(command)) return 'confirm-call';
  if (/\b(ligar|ligue|ligacao|telefonar|chamar|chame|chamada)\b/.test(command)) return 'family-call';
  if (/\b(telefone|onde fica|qual e|qual a|minha)\b/.test(command) && /\b(ubs|posto|unidade)\b/.test(command)) return 'ubs';
  if (/\b(ubs|posto de saude|unidade de saude)\b/.test(command)) return 'ubs';
  if (/\b(contato|contatos|familia|familiar|filha|filho|cuidador)\b/.test(command)) return 'family';
  if (/\b(proxima|proximo|quando)\b/.test(command) && /\b(consulta|consultas)\b/.test(command)) return 'next-consultation';
  if (/\b(proxima|proximo|quando)\b/.test(command) && /\b(exame|exames)\b/.test(command)) return 'next-exam';
  if (/\b(proxima|proximo|quando)\b/.test(command) && /\b(agenda|compromisso)\b/.test(command)) return 'next-appointment';
  if (/\b(exame|exames)\b/.test(command)) return 'exams';
  if (/\b(consulta|consultas)\b/.test(command)) return 'consultations';
  if (/\b(agenda|compromissos)\b/.test(command)) return 'agenda';
  if (/\b(proximo|proxima|quando|que horas|horario)\b/.test(command) && /\b(medicamento|medicamentos|remedio|remedios)\b/.test(command)) return 'next-medication';
  if (/\b(medicamento|medicamentos|remedio|remedios)\b/.test(command)) return 'medications';
  return 'unknown';
}

export function familyCallQuestion(contacts = []) {
  const names = contacts.map((contact) => String(contact.name || '').trim()).filter(Boolean);
  if (!names.length) return 'Você ainda não tem contatos cadastrados. Cadastre um contato na área Família.';
  const options = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} ou ${names.at(-1)}`;
  return `Para quem você quer ligar? ${options}?`;
}

export function findSpokenFamilyContacts(contacts = [], transcript = '') {
  const spoken = ` ${normalizeText(transcript)} `;
  const contains = (name) => name && spoken.includes(` ${name} `);
  const named = contacts.filter((contact) => normalizeText(contact.name));
  const fullMatches = named.filter((contact) => contains(normalizeText(contact.name)));
  if (fullMatches.length) return fullMatches;
  return named.filter((contact) => contains(normalizeText(contact.name).split(' ')[0]));
}

export function createVoiceResponse(state, intent, { now = new Date(), nextReminder = null } = {}) {
  const medications = state.medications ?? [];
  const ubs = state.ubs;
  const contacts = state.familyContacts ?? [];
  const future = futureAppointments(state, now);

  if (intent === 'emergency-call') {
    return response('Abrindo o discador para o Corpo de Bombeiros, 193.', intent, { dialEmergency: true, emergencyNumber: '193' });
  }
  if (intent === 'samu-call') {
    return response('Abrindo o discador para o SAMU, 192.', intent, { dialEmergency: true, emergencyNumber: '192' });
  }

  if (intent === 'medications') {
    if (!medications.length) return response('Você não tem medicamentos cadastrados no momento.', intent);
    return response(`Você tem ${medications.length === 1 ? 'um medicamento cadastrado' : `${medications.length} medicamentos cadastrados`}: ${medications.map(medicationSentence).join('. ')}.`, intent);
  }
  if (intent === 'next-medication') {
    const medication = nextReminder?.medicationId ? medications.find((item) => item.id === nextReminder.medicationId) : medications[0];
    if (!medication) return response('Não há medicamentos cadastrados.', intent);
    const time = nextReminder?.time || medication.times?.[0];
    const dosage = medication.dosage ? `, ${medication.dosage}` : '';
    return response(time ? `Seu próximo lembrete é de ${medication.name}${dosage}, às ${formatTime(time)}.` : `${medication.name}${dosage} não tem horário de lembrete cadastrado.`, intent);
  }
  if (intent === 'consultations' || intent === 'exams') {
    const type = intent === 'consultations' ? 'consulta' : 'exame';
    const matches = future.filter((appointment) => normalizeText(appointment.type) === type);
    if (!matches.length) return response(`Você não tem ${type === 'consulta' ? 'nenhuma consulta marcada' : 'nenhum exame marcado'} no momento.`, intent);
    const prefix = matches.length === 1 ? 'Você tem ' : `Você tem ${matches.length} ${type === 'consulta' ? 'consultas marcadas' : 'exames marcados'}: `;
    return response(`${prefix}${matches.map(appointmentSentence).join(' ')}`, intent);
  }
  if (intent === 'agenda') {
    if (!future.length) return response('Você não tem consultas ou exames marcados no momento.', intent);
    const prefix = future.length === 1 ? 'Você tem ' : `Você tem ${future.length} compromissos marcados: `;
    return response(`${prefix}${future.map(appointmentSentence).join(' ')}`, intent);
  }
  if (intent === 'next-appointment' || intent === 'next-consultation' || intent === 'next-exam') {
    const type = intent === 'next-consultation' ? 'consulta' : intent === 'next-exam' ? 'exame' : null;
    const appointment = type ? future.find((item) => normalizeText(item.type) === type) : future[0];
    if (!appointment) return response(type ? `Você não tem ${type === 'consulta' ? 'nenhuma consulta marcada' : 'nenhum exame marcado'} no momento.` : 'Você não tem consultas ou exames marcados no momento.', intent);
    return response(`Seu próximo compromisso é ${appointmentSentence(appointment)}`, intent);
  }
  if (intent === 'ubs') {
    if (!ubs?.name) return response('Não há uma UBS cadastrada. Cadastre uma unidade na área Minha UBS.', intent);
    const parts = [ubs.name];
    if (ubs.neighborhood) parts.push(`no bairro ${ubs.neighborhood}`);
    if (ubs.address) parts.push(`endereço ${ubs.address}`);
    parts.push(ubs.phone ? `telefone ${ubs.phone}` : 'telefone não cadastrado');
    return response(`Sua UBS é ${parts.join(', ')}.`, intent);
  }
  if (intent === 'ubs-call') {
    if (!ubs?.phone) return response('Não há telefone cadastrado para a sua UBS. Por segurança, não vou abrir o discador.', intent);
    return response(`Deseja abrir o discador para ${ubs.name}? Diga confirmar ligação ou toque em Confirmar ligação.`, intent, { requiresCallConfirmation: true });
  }
  if (intent === 'family') {
    if (!contacts.length) return response('Você não tem contatos familiares cadastrados no momento.', intent);
    const list = contacts.map((contact) => {
      const relation = contact.relationship ? `, ${contact.relationship}` : '';
      const phone = contact.phone ? `, telefone ${contact.phone}` : ', telefone não cadastrado';
      return `${contact.name || 'Contato'}${relation}${phone}`;
    });
    return response(`Você tem ${contacts.length === 1 ? 'um contato cadastrado' : `${contacts.length} contatos cadastrados`}: ${list.join('. ')}.`, intent);
  }
  return response('Não entendi. Você pode perguntar sobre medicamentos, agenda, exames, sua UBS ou família.', 'unknown');
}

export function createMenuReading(state, section, options = {}) {
  const intentBySection = { medications: 'medications', consultations: 'agenda', family: 'family', ubs: 'ubs' };
  return createVoiceResponse(state, intentBySection[section] || 'unknown', options);
}

export { normalizeText };
