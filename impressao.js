// Impressão térmica (ESC/POS) do pedido. Sem dependências.
// O navegador não fala direto com a impressora: os bytes vão para o app RawBT
// (Android), que os entrega à impressora por Bluetooth, USB ou rede.
window.Impressao = (() => {
  const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

  // Acentos em CP860 (portuguesa), a tabela que a impressora usa após ESC t 3.
  // Se o ESC t for ignorado, a impressora brasileira já vem em PC860 de fábrica.
  const CP860 = {
    "á": 0xa0, "à": 0x85, "â": 0x83, "ã": 0x84, "é": 0x82, "ê": 0x88, "è": 0x8a,
    "í": 0xa1, "ó": 0xa2, "ô": 0x93, "õ": 0x94, "ú": 0xa3, "ü": 0x81, "ç": 0x87,
    "Á": 0x86, "À": 0x91, "Â": 0x8f, "Ã": 0x8e, "É": 0x90, "Ê": 0x89, "Í": 0x8b,
    "Ó": 0x9f, "Ô": 0x8c, "Õ": 0x99, "Ú": 0x96, "Ç": 0x80, "º": 0xa7, "ª": 0xa6, "•": 0x07,
  };

  function codificar(texto) {
    const saida = [];
    for (const ch of String(texto ?? "")) {
      const cod = ch.codePointAt(0);
      if (CP860[ch] !== undefined) saida.push(CP860[ch]);
      else if (cod >= 0x20 && cod < 0x7f) saida.push(cod);
      else saida.push(0x3f); // "?" para emoji e o que a impressora não tem
    }
    return saida;
  }

  // Quebra em linhas de até `largura` caracteres, sem cortar palavra (corta só as gigantes)
  function quebrar(texto, largura) {
    const linhas = [];
    let atual = "";
    for (let palavra of String(texto ?? "").replace(/\s+/g, " ").trim().split(" ")) {
      while (palavra.length > largura) {
        if (atual) { linhas.push(atual); atual = ""; }
        linhas.push(palavra.slice(0, largura));
        palavra = palavra.slice(largura);
      }
      if (!palavra) continue;
      if (!atual) atual = palavra;
      else if ((atual + " " + palavra).length <= largura) atual += " " + palavra;
      else { linhas.push(atual); atual = palavra; }
    }
    if (atual) linhas.push(atual);
    return linhas;
  }

  // Monta o cupom da cozinha/copa. `colunas`: 48 para papel de 80 mm, 32 para 58 mm.
  function montarTicket(p, { colunas = 48, estabelecimento = "" } = {}) {
    const b = [];
    const cru = (...bytes) => b.push(...bytes);
    const texto = (t) => b.push(...codificar(t));
    const linha = (t = "") => { texto(t); cru(LF); };
    const alinhar = (n) => cru(ESC, 0x61, n);          // 0 esq, 1 centro
    const negrito = (on) => cru(ESC, 0x45, on ? 1 : 0);
    const tamanho = (n) => cru(GS, 0x21, n);           // 0x00 normal, 0x11 dobro, 0x01 dobro de altura
    const separador = (c = "-") => linha(c.repeat(colunas));

    cru(ESC, 0x40);       // inicializa
    cru(ESC, 0x74, 3);    // tabela CP860 / PC860 (acentos)

    alinhar(1);
    if (estabelecimento) {
      negrito(true);
      quebrar(estabelecimento, colunas).forEach(linha);
      negrito(false);
    }
    tamanho(0x11); negrito(true);
    linha(`PEDIDO #${p.numero}`);
    linha(p.mesas?.rotulo || "Mesa");
    tamanho(0); negrito(false);
    alinhar(0);
    separador("=");

    linha(`Cliente: ${p.cliente_nome}`);
    const hora = new Date(p.criado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    linha(`Hora: ${hora}`);
    separador();

    for (const i of p.pedido_itens || []) {
      tamanho(0x01); negrito(true);
      const recuo = `${i.quantidade}x `;
      quebrar(i.nome_snapshot, colunas - recuo.length - 1).forEach((l, n) =>
        linha((n === 0 ? recuo : " ".repeat(recuo.length)) + l));
      tamanho(0); negrito(false);
    }

    if (p.observacao) {
      separador();
      negrito(true); linha("OBSERVAÇÃO:"); negrito(false);
      quebrar(p.observacao, colunas).forEach(linha);
    }
    separador("=");
    cru(ESC, 0x4a, 45); // avança ~1,5 linha (45 pontos) antes do corte
    cru(GS, 0x56, 0x42, 0x00); // corta (feed + corte parcial); sem guilhotina é ignorado
    return Uint8Array.from(b);
  }

  const fmtBRL = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  // Monta o cupom da conta inteira da mesa (todos os pedidos dela), para o cliente conferir
  // ou o balcão bater com o caixa. `colunas`: 48 para papel de 80 mm, 32 para 58 mm.
  // `conta`: { mesaRotulo, fechadaEm (null se ainda aberta), pedidos: [{numero, cliente_nome, status, total, pedido_itens}] }.
  function montarConta(conta, { colunas = 48, estabelecimento = "" } = {}) {
    const b = [];
    const cru = (...bytes) => b.push(...bytes);
    const texto = (t) => b.push(...codificar(t));
    const linha = (t = "") => { texto(t); cru(LF); };
    const linhaDupla = (esq, dir) => linha(esq + " ".repeat(Math.max(1, colunas - esq.length - dir.length)) + dir);
    const alinhar = (n) => cru(ESC, 0x61, n);          // 0 esq, 1 centro
    const negrito = (on) => cru(ESC, 0x45, on ? 1 : 0);
    const tamanho = (n) => cru(GS, 0x21, n);
    const separador = (c = "-") => linha(c.repeat(colunas));

    cru(ESC, 0x40);       // inicializa
    cru(ESC, 0x74, 3);    // tabela CP860 / PC860 (acentos)

    alinhar(1);
    if (estabelecimento) {
      negrito(true);
      quebrar(estabelecimento, colunas).forEach(linha);
      negrito(false);
    }
    tamanho(0x11); negrito(true);
    linha("CONTA");
    linha(conta.mesaRotulo || "Mesa");
    tamanho(0); negrito(false);
    alinhar(0);
    const hora = new Date(conta.fechadaEm || Date.now()).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    linha(conta.fechadaEm ? `Fechada em: ${hora}` : `Impresso em: ${hora}`);
    separador("=");

    let total = 0;
    const pedidosOrdenados = [...(conta.pedidos || [])].sort((a, b) => (a.numero || 0) - (b.numero || 0));
    for (const p of pedidosOrdenados) {
      negrito(true);
      linha(`#${p.numero} ${p.cliente_nome}${p.status === "cancelado" ? " (cancelado)" : ""}`);
      negrito(false);
      for (const i of p.pedido_itens || []) {
        quebrar(`${i.quantidade}x ${i.nome_snapshot}`, colunas).forEach(linha);
      }
      if (p.status === "cancelado") {
        linha("(fora do total)");
      } else {
        total += Number(p.total);
        linhaDupla("Subtotal", fmtBRL(p.total));
      }
      separador();
    }

    tamanho(0x11); negrito(true);
    linhaDupla("TOTAL", fmtBRL(total));
    tamanho(0); negrito(false);

    cru(ESC, 0x4a, 45); // avança ~1,5 linha (45 pontos) antes do corte
    cru(GS, 0x56, 0x42, 0x00); // corta (feed + corte parcial); sem guilhotina é ignorado
    return Uint8Array.from(b);
  }

  function paraBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // "rawbt": abre o app RawBT no Android (precisa de um toque do usuário; o Chrome bloqueia sem ele).
  // "ponte": entrega à ponte local (ferramentas/ponte_impressora.py), que roda num computador ligado à impressora.
  // Palpite inicial para quem ainda não escolheu nas configurações; o "Site para computador" do
  // navegador pode esconder "Android" do user agent, então isto é só um valor padrão, não uma decisão.
  function metodoPadrao() {
    return /Android/i.test(navigator.userAgent) ? "rawbt" : "ponte";
  }

  const PONTE = "http://127.0.0.1:9101";
  async function imprimir(bytes, metodo = metodoPadrao()) {
    if (metodo === "rawbt") {
      window.location.href = "rawbt:base64," + paraBase64(bytes);
      return;
    }
    let r;
    try {
      r = await fetch(PONTE, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes });
    } catch (e) {
      throw new Error("A ponte da impressora não está rodando neste computador.");
    }
    if (!r.ok) throw new Error("A ponte não conseguiu falar com a impressora (ligada e pareada?).");
  }

  return { montarTicket, montarConta, imprimir, metodoPadrao, codificar, quebrar, paraBase64 };
})();
