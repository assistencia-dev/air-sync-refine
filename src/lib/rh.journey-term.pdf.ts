import logoAsset from "@/assets/logo-dbs-air.jpg.asset.json";

type JsPdfConstructor = new (options?: Record<string, unknown>) => any;

declare global {
  interface Window {
    jspdf?: { jsPDF?: JsPdfConstructor };
  }
}

async function loadBrowserJsPdf(): Promise<JsPdfConstructor> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("A geração do PDF está disponível somente no painel do colaborador.");
  }
  if (window.jspdf?.jsPDF) return window.jspdf.jsPDF;

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-rh-journey-jspdf="true"]');
    const script = existing ?? document.createElement("script");
    const onLoad = () => window.jspdf?.jsPDF ? resolve() : reject(new Error("O gerador de PDF não ficou disponível."));
    const onError = () => reject(new Error("Não foi possível carregar o gerador de PDF local. Atualize a página e tente novamente."));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      script.src = "/vendor/jspdf.umd.min.js";
      script.dataset.rhJourneyJspdf = "true";
      document.head.appendChild(script);
    }
  });

  if (!window.jspdf?.jsPDF) throw new Error("O gerador de PDF não ficou disponível.");
  return window.jspdf.jsPDF;
}

async function loadDbsLogoDataUrl(): Promise<string | null> {
  try {
    const response = await fetch(logoAsset.url, { credentials: "same-origin" });
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function addDbsLogo(pdf: any, dataUrl: string, x: number, y: number) {
  // Use the image's intrinsic dimensions; never force the DBS logo into a fixed aspect ratio.
  const image = pdf.getImageProperties(dataUrl);
  const intrinsicWidth = Number(image.width);
  const intrinsicHeight = Number(image.height);
  if (!Number.isFinite(intrinsicWidth) || !Number.isFinite(intrinsicHeight) || intrinsicWidth <= 0 || intrinsicHeight <= 0) {
    throw new Error("Não foi possível identificar as proporções da logo DBS.");
  }
  const maxWidth = 56;
  const maxHeight = 22;
  const scale = Math.min(maxWidth / intrinsicWidth, maxHeight / intrinsicHeight);
  const renderedWidth = intrinsicWidth * scale;
  const renderedHeight = intrinsicHeight * scale;
  pdf.addImage(dataUrl, "JPEG", x, y, renderedWidth, renderedHeight, undefined, "FAST");
}

export type JourneyTermPdfInput = {
  companyName: string;
  companyCnpj: string;
  companySignerName: string;
  companySignatureData: string;
  companySignedAt: string;
  employeeName: string;
  employeeCpf: string;
  employeeSignatureData: string;
  employeeSignedAt: string;
  effectiveDate: string;
};

const ptDate = (value: string) => {
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00" : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "long" }).format(parsed);
};

const ptDateTime = (value: string) => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(parsed);
};

export async function buildJourneyTermPdfDataUrl(input: JourneyTermPdfInput) {
  const JsPdf = await loadBrowserJsPdf();
  const pdf = new JsPdf({ orientation: "portrait", unit: "mm", format: "a4" });
  const left = 20;
  const right = 190;
  const width = right - left;
  const brandLogoDataUrl = await loadDbsLogoDataUrl();
  if (brandLogoDataUrl) addDbsLogo(pdf, brandLogoDataUrl, left, 8);
  pdf.setFont("times", "bold");
  pdf.setFontSize(9);
  pdf.setTextColor(26, 54, 86);
  pdf.text("DBS AIR REFRIGERACAO LTDA", right, 18, { align: "right" });
  pdf.setTextColor(0, 0, 0);
  let y = 39;

  const paragraph = (text: string, size = 10.8, gap = 4.5) => {
    pdf.setFont("times", "normal");
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(text, width);
    pdf.text(lines, left, y, { lineHeightFactor: 1.27 });
    y += lines.length * size * 0.3528 * 1.27 + gap;
  };

  const heading = (text: string) => {
    y += 2;
    pdf.setFont("times", "bold");
    pdf.setFontSize(11.5);
    pdf.text(text.toLocaleUpperCase("pt-BR"), left, y);
    y += 7;
  };

  pdf.setFont("times", "bold");
  pdf.setFontSize(15);
  pdf.text("TERMO DE CIÊNCIA E FORMALIZAÇÃO", 105, y, { align: "center" });
  y += 8;
  pdf.text("DE JORNADA DE TRABALHO - ESCALA 5X2", 105, y, { align: "center" });
  y += 11;
  pdf.setFont("times", "bold");
  pdf.setFontSize(10.5);
  pdf.text(input.companyName, left, y);
  y += 5;
  pdf.setFont("times", "normal");
  pdf.text("CNPJ: " + input.companyCnpj, left, y);
  y += 10;

  paragraph(
    "A empresa " + input.companyName + ", CNPJ: " + input.companyCnpj +
    ", informa que, em razão da reorganização de sua jornada de trabalho e de suas necessidades operacionais, será adotada a escala de trabalho 5x2, que entrará em vigor a partir do dia " +
    ptDate(input.effectiveDate) + ", com possibilidade de convocação eventual para trabalho aos sábados, conforme as condições estabelecidas neste termo.",
  );

  heading("1. DO HORÁRIO FIXO DE TRABALHO");
  paragraph("A jornada habitual de trabalho será cumprida da seguinte forma:");
  paragraph("De segunda a sexta-feira: das 08h30 às 17h54, com 1 (uma) hora de intervalo para refeição e descanso.", 10.5, 2.5);
  paragraph("Sábados e domingos: dias destinados ao descanso semanal, ressalvada a possibilidade de convocação eventual para trabalho aos sábados, nos termos deste documento.", 10.5);

  heading("2. DO TRABALHO EVENTUAL AOS SÁBADOS");
  paragraph("Em situações excepcionais, de acordo com as necessidades operacionais da empresa, o empregado poderá ser convocado para trabalhar aos sábados, no horário das 08h30 às 12h30.");
  paragraph("A empresa comunicará previamente ao empregado a necessidade de comparecimento, informando os dias em que haverá convocação.");
  paragraph("As horas trabalhadas aos sábados serão remuneradas como horas extraordinárias, com o adicional legal ou convencional aplicável, ou compensadas mediante acordo válido, observadas as disposições legais e a convenção coletiva da categoria.");

  heading("3. DA ALTERNÂNCIA DOS HORÁRIOS");
  paragraph("A eventual alternância dos horários de trabalho ocorrerá conforme as necessidades dos serviços e mediante comunicação prévia ao empregado, respeitando-se a jornada contratual, o limite semanal de 42 (quarenta e duas) horas, os intervalos e períodos de descanso previstos na legislação trabalhista, bem como as disposições da convenção coletiva aplicável.");

  heading("4. DAS DISPOSIÇÕES FINAIS");
  paragraph("O presente termo tem por finalidade formalizar a ciência do empregado quanto à organização da jornada de trabalho e à possibilidade de convocação eventual para trabalho aos sábados, não representando autorização para alterações contratuais prejudiciais ao empregado ou para o descumprimento da legislação trabalhista.");

  pdf.addPage();
  if (brandLogoDataUrl) addDbsLogo(pdf, brandLogoDataUrl, left, 8);
  pdf.setFont("times", "bold");
  pdf.setFontSize(9);
  pdf.setTextColor(26, 54, 86);
  pdf.text("DBS AIR REFRIGERACAO LTDA", right, 18, { align: "right" });
  pdf.setTextColor(0, 0, 0);
  y = 39;
  paragraph("Por estarem cientes e de acordo com as condições aqui estabelecidas, as partes assinam o presente termo.", 11, 9);
  pdf.setFont("times", "normal");
  pdf.setFontSize(10.5);
  pdf.text("Local e data: Rio de Janeiro/RJ, " + ptDateTime(input.employeeSignedAt), left, y);
  y += 18;

  pdf.setFont("times", "bold");
  pdf.setFontSize(11);
  pdf.text(input.companyName, left, y);
  y += 5;
  pdf.setFont("times", "normal");
  pdf.setFontSize(9);
  pdf.text("CNPJ: " + input.companyCnpj, left, y);
  y += 4;
  pdf.addImage(input.companySignatureData, "PNG", left, y, 62, 19, undefined, "FAST");
  y += 21;
  pdf.setDrawColor(115, 130, 145);
  pdf.line(left, y, 105, y);
  y += 5;
  pdf.setFont("times", "bold");
  pdf.setFontSize(10.5);
  pdf.text("Representante da empresa: " + input.companySignerName, left, y);
  y += 5;
  pdf.setFont("times", "normal");
  pdf.setFontSize(9);
  pdf.text("Assinado em: " + ptDateTime(input.companySignedAt), left, y);
  y += 20;

  pdf.setFont("times", "bold");
  pdf.setFontSize(11);
  pdf.text("EMPREGADO(A): " + input.employeeName, left, y);
  y += 5;
  pdf.setFont("times", "normal");
  pdf.setFontSize(10);
  pdf.text("CPF: " + input.employeeCpf, left, y);
  y += 4;
  pdf.addImage(input.employeeSignatureData, "PNG", left, y, 62, 19, undefined, "FAST");
  y += 21;
  pdf.setDrawColor(115, 130, 145);
  pdf.line(left, y, 105, y);
  y += 5;
  pdf.setFont("times", "normal");
  pdf.setFontSize(9);
  pdf.text("Assinatura do empregado(a)", left, y);
  y += 5;
  pdf.text("Assinado em: " + ptDateTime(input.employeeSignedAt), left, y);

  pdf.setDrawColor(225, 231, 237);
  pdf.line(left, 278, right, 278);
  pdf.setFont("times", "normal");
  pdf.setFontSize(8);
  pdf.setTextColor(105, 118, 132);
  pdf.text("Termo individual - Escala 5x2 - Documento v1", left, 284);
  pdf.text("DBS AIR REFRIGERACAO LTDA", right, 284, { align: "right" });

  const bytes = new Uint8Array(pdf.output("arraybuffer"));
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return "data:application/pdf;base64," + window.btoa(binary);
}
