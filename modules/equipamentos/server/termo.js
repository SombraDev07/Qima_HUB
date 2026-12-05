// Termo de responsabilidade em PDF: um modelo só para notebook com ou sem periféricos (e demais equipamentos).
// Seções sem conteúdo não aparecem. A assinatura é no papel.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import logo from './logo.js';

const A4 = [595.28, 841.89];
const M = 40;
const LARG = A4[0] - 2 * M;
const AZUL = rgb(0.047, 0.188, 0.243), CINZA = rgb(0.42, 0.45, 0.48), LINHA = rgb(0.8, 0.82, 0.84), FUNDO = rgb(0.94, 0.95, 0.96), PRETO = rgb(0.1, 0.1, 0.1);

const INTRO = 'Ao assinar este termo, o(a) colaborador(a) declara estar ciente e concordar com as seguintes condições:';
const CLAUSULAS = [
  'O equipamento descrito acima é de propriedade da QIMA e foi disponibilizado exclusivamente para uso profissional.',
  'O(A) colaborador(a) é responsável pela guarda, conservação e uso adequado do equipamento durante todo o período de utilização.',
  'Qualquer dano, extravio ou uso inadequado deve ser comunicado imediatamente ao departamento de TI.',
  'O equipamento deve ser devolvido nas mesmas condições em que foi entregue ao término do contrato de trabalho ou quando solicitado pela empresa.',
  'O(A) colaborador(a) autoriza o monitoramento remoto do equipamento via plataforma Datto RMM para fins de suporte técnico e segurança da informação.',
  'O(A) colaborador(a) compromete-se a não instalar softwares não autorizados, manter o sistema atualizado e seguir as políticas de TI da QIMA.',
  'Ressarcimento por dano ou extravio: Em caso de dano por culpa (negligência, imprudência ou imperícia) ou dolo, ou de extravio do equipamento, o(a) colaborador(a) ficará obrigado(a) a ressarcir a QIMA pelo valor de mercado do bem, conforme apurado à época do dano ou extravio, nos termos do art. 462 da Consolidação das Leis do Trabalho (CLT) — que autoriza desconto em folha mediante acordo escrito — e do art. 186 c/c art. 927 do Código Civil Brasileiro, que estabelecem a obrigação de reparar o dano causado por ato ilícito. O desconto em folha de pagamento somente ocorrerá mediante autorização expressa do(a) colaborador(a) ou decisão judicial, respeitados os limites legais.',
];

const dataExtenso = (quando) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'long', year: 'numeric' })
  .format(new Date(quando ? `${String(quando).slice(0, 19).replace(' ', 'T')}Z` : Date.now()));

/** Pacote: vários termos num PDF só, cada um começando em página nova. */
export async function juntarPdfs(pdfs) {
  const doc = await PDFDocument.create();
  doc.setTitle('Termos de responsabilidade');
  for (const bytes of pdfs) {
    const origem = await PDFDocument.load(bytes);
    for (const pagina of await doc.copyPages(origem, origem.getPageIndices())) doc.addPage(pagina);
  }
  return doc.save();
}

export async function gerarPdf({ numero, emitidoEm, tipo, local, lider, pessoa, itens }) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Termo de responsabilidade ${numero}`);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const forte = await doc.embedFont(StandardFonts.HelveticaBold);
  const imagem = await doc.embedJpg(logo); // em texto: um Buffer pequeno vem de um bloco compartilhado e o pdf-lib se perde
  const aceitos = new Set(normal.getCharacterSet());
  // as fontes padrão do PDF não têm todos os caracteres: o que faltar vira "?"
  const limpo = (v) => [...String(v ?? '').normalize('NFC').replace(/\s+/g, ' ')].map((c) => (aceitos.has(c.codePointAt(0)) ? c : '?')).join('');

  let pagina, y;
  const novaPagina = () => { pagina = doc.addPage(A4); y = A4[1] - M; };
  const caber = (h) => { if (y - h < M + 14) novaPagina(); };
  const escrever = (t, x, yy, { f = normal, s = 9, cor = PRETO } = {}) => pagina.drawText(limpo(t), { x, y: yy, size: s, font: f, color: cor });
  const quebrar = (t, larg, f = normal, s = 9) => {
    const linhas = [];
    let atual = '';
    for (let palavra of limpo(t).split(' ')) {
      const junto = atual ? `${atual} ${palavra}` : palavra;
      if (f.widthOfTextAtSize(junto, s) <= larg) { atual = junto; continue; }
      if (atual) linhas.push(atual);
      while (f.widthOfTextAtSize(palavra, s) > larg) { // palavra maior que a coluna
        let n = palavra.length - 1;
        while (n > 1 && f.widthOfTextAtSize(palavra.slice(0, n), s) > larg) n--;
        linhas.push(palavra.slice(0, n));
        palavra = palavra.slice(n);
      }
      atual = palavra;
    }
    if (atual) linhas.push(atual);
    return linhas.length ? linhas : [''];
  };
  const regua = (x1, x2, yy, cor = LINHA) => pagina.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: 0.7, color: cor });

  let secao = 0;
  const titulo = (t, reserva = 40) => {
    caber(reserva + 22);
    y -= 17;
    escrever(`${++secao}. ${t}`, M, y, { f: forte, s: 9.5, cor: AZUL });
    y -= 5;
    regua(M, M + LARG, y, AZUL);
    y -= 3;
  };

  /** Tabela simples. colunas: [{ t, w }] (w = fração); linha: { c: [textos], extra?: texto embaixo } */
  const tabela = (colunas, linhas) => {
    const larguras = colunas.map((c) => c.w * LARG);
    const xs = larguras.map((_, i) => M + larguras.slice(0, i).reduce((a, b) => a + b, 0));
    const cabecalho = () => {
      pagina.drawRectangle({ x: M, y: y - 14, width: LARG, height: 14, color: FUNDO });
      colunas.forEach((c, i) => escrever(c.t, xs[i] + 4, y - 10, { f: forte, s: 8 }));
      y -= 14;
    };
    caber(40);
    cabecalho();
    for (const l of linhas) {
      const celulas = l.c.map((v, i) => quebrar(v || '—', larguras[i] - 8, normal, 8.5));
      const extra = l.extra ? quebrar(l.extra, LARG - 8, normal, 7.5) : [];
      const alt = Math.max(...celulas.map((c) => c.length)) * 10.5 + extra.length * 9.5 + 5;
      if (y - alt < M + 14) { novaPagina(); cabecalho(); }
      celulas.forEach((c, i) => c.forEach((t, k) => escrever(t, xs[i] + 4, y - 10 - k * 10.5, { s: 8.5 })));
      const base = y - 10 - (Math.max(...celulas.map((c) => c.length)) - 1) * 10.5;
      extra.forEach((t, k) => escrever(t, xs[0] + 4, base - 10 - k * 9.5, { s: 7.5, cor: CINZA }));
      y -= alt;
      regua(M, M + LARG, y);
    }
  };

  /** Pares rótulo + valor em duas colunas; valor vazio vira linha para preencher à mão. */
  const campos = (pares) => {
    for (let i = 0; i < pares.length; i += 2) {
      caber(17);
      y -= 14;
      pares.slice(i, i + 2).forEach(([rotulo, valor], k) => {
        const x = M + k * (LARG / 2);
        escrever(`${rotulo}:`, x, y, { f: forte, s: 8.5 });
        const ini = x + forte.widthOfTextAtSize(`${rotulo}:`, 8.5) + 4, fim = x + LARG / 2 - 10;
        if (valor) escrever(quebrar(valor, fim - ini, normal, 9)[0], ini, y);
        else regua(ini, fim, y - 1);
      });
    }
  };

  /** Duas linhas de assinatura lado a lado, cada uma com a data. */
  const assinaturas = (pares) => {
    caber(56);
    y -= 30;
    const w = (LARG - 30) / 2;
    pares.forEach(([nome, papel], k) => {
      const x = M + k * (w + 30);
      regua(x, x + w, y, PRETO);
      escrever(quebrar(nome, w, forte, 8.5)[0], x, y - 11, { f: forte, s: 8.5 });
      escrever(papel, x, y - 21, { s: 8, cor: CINZA });
      escrever('Data: ____/____/________', x, y - 33, { s: 8 });
    });
    y -= 36;
  };

  // ---------------------------------------------------------------- cabeçalho
  novaPagina();
  const lw = 92, lh = (lw * imagem.height) / imagem.width;
  pagina.drawImage(imagem, { x: M, y: y - lh, width: lw, height: lh });
  const direita = (t, yy, f, s, cor) => escrever(t, M + LARG - f.widthOfTextAtSize(limpo(t), s), yy, { f, s, cor });
  direita('TERMO DE RESPONSABILIDADE DE EQUIPAMENTO', y - 9, forte, 11.5, AZUL);
  direita(`${numero} · ${local ? `${local}, ` : ''}${dataExtenso(emitidoEm)}`, y - 22, normal, 8.5, CINZA);
  y -= Math.max(lh, 24) + 2;

  // termo do estoque: diz com quem está cada item
  const onde = (e) => (tipo === 'estoque' ? `Com: ${e.com || `${pessoa.nome} (líder)`}` : '');

  titulo('DADOS DO COLABORADOR', 60);
  campos([['Nome completo', pessoa.nome], ['E-mail corporativo', pessoa.email], ['Cargo', pessoa.cargo], ['Admissão', ''],
    ['Unidade / grupo', pessoa.unidade], ['ID', ''], ...(tipo === 'auditor' || tipo === 'pessoa' ? [['Líder responsável', lider]] : []), ...(tipo === 'auditor' ? [['Função no termo', 'Auditor(a)']] : [])]);

  // ---------------------------------------------------------------- equipamentos e periféricos
  const principais = itens.filter((e) => e.tipo !== 'Monitor');
  if (principais.length) {
    titulo(`DADOS ${principais.length > 1 ? 'DOS EQUIPAMENTOS' : 'DO EQUIPAMENTO'}`);
    tabela([{ t: 'Tipo', w: 0.17 }, { t: 'Modelo', w: 0.35 }, { t: 'Patrimônio (ID)', w: 0.23 }, { t: 'Nº de série / IMEI', w: 0.25 }],
      principais.map((e) => ({
        c: [e.tipo, e.modelo, e.patrimonio, e.serie],
        extra: [onde(e), e.tipo === 'Notebook'
          ? `Hostname: ${e.hostname || '________'}   ·   Sistema operacional: ${e.so || '________'}   ·   MAC: ${e.mac || '________'}   ·   Status no Datto: ${e.datto || '________'}`
          : ''].filter(Boolean).join('   ·   ') || null,
      })));
  }
  const perifericos = [
    ...itens.filter((e) => e.headset).map((e) => ({ c: ['Headset', e.headset, e.patrimonio] })),
    ...itens.filter((e) => e.kit).map((e) => ({ c: ['Kit teclado e mouse sem fio', e.kit, e.patrimonio] })),
    ...itens.filter((e) => e.tipo === 'Monitor').map((e) => ({ c: ['Monitor', `${e.modelo}${e.serie ? ` · série ${e.serie}` : ''}`, e.patrimonio], extra: onde(e) || null })),
  ];
  if (perifericos.length) {
    titulo('PERIFÉRICOS ENTREGUES');
    tabela([{ t: 'Item', w: 0.28 }, { t: 'Modelo', w: 0.47 }, { t: 'Patrimônio', w: 0.25 }], perifericos);
  }

  // ---------------------------------------------------------------- cláusulas
  titulo('TERMOS DE RESPONSABILIDADE');
  const paragrafo = (t, recuo, marca) => {
    const linhas = quebrar(t, LARG - recuo, normal, 8);
    caber(linhas.length * 9.6 + 3);
    linhas.forEach((l, i) => { y -= 9.6; if (!i && marca) escrever(marca, M, y, { s: 8 }); escrever(l, M + recuo, y, { s: 8 }); });
    y -= 2;
  };
  paragrafo(INTRO, 0);
  CLAUSULAS.forEach((c, i) => paragrafo(c, 14, `${i + 1}.`));

  titulo('ASSINATURAS', 60);
  assinaturas([[pessoa.nome, 'Colaborador(a)'], ['TI QIMA', 'Responsável pela entrega']]);

  // ---------------------------------------------------------------- devolução (preenchida à mão)
  titulo('DEVOLUÇÃO DO EQUIPAMENTO', 150);
  y -= 10;
  escrever('Preencher somente quando o colaborador for desligado ou devolver o equipamento.', M, y, { s: 7.5, cor: CINZA });
  campos([['Data da devolução', ''], ['Recebido por (TI)', '']]);
  const marcar = (rotulo, opcoes) => {
    caber(15);
    y -= 14;
    escrever(rotulo, M, y, { f: forte, s: 8.5 });
    let x = M + 95;
    for (const o of opcoes) {
      const w = 12 + normal.widthOfTextAtSize(limpo(o), 8.5) + 14;
      if (x + w > M + LARG) { x = M + 95; y -= 13; caber(0); }
      pagina.drawRectangle({ x, y: y - 1, width: 8, height: 8, borderWidth: 0.8, borderColor: PRETO });
      escrever(o, x + 12, y, { s: 8.5 });
      x += w;
    }
  };
  const devolvidos = [...new Set([
    ...principais.map((e) => e.tipo),
    ...(itens.some((e) => e.tipo === 'Monitor') ? ['Monitor'] : []),
    ...(itens.some((e) => e.kit) ? ['Kit teclado e mouse'] : []),
    ...(itens.some((e) => e.headset) ? ['Headset'] : []),
  ])];
  marcar('Itens devolvidos:', [...devolvidos, 'Outros: ______________']);
  marcar('Condição:', ['Sem avarias', 'Com avarias']);
  campos([['Observações', '']]);
  assinaturas([[pessoa.nome, 'Colaborador(a) — devolução'], ['TI QIMA', 'Responsável pelo recebimento']]);

  const paginas = doc.getPages();
  paginas.forEach((p, i) => p.drawText(limpo(`${numero} · página ${i + 1} de ${paginas.length}`), { x: M, y: 22, size: 7, font: normal, color: CINZA }));
  return doc.save();
}
