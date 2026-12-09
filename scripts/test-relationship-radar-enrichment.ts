import assert from "node:assert/strict";
import {
  extractPublicEmailsAndPhones,
  extractPublicContactMethods,
  findPublicContactPageUrls,
} from "../supabase/functions/relationship-radar-search/contact-enrichment.ts";

const fromHtml = extractPublicEmailsAndPhones(
  "<main>Contato: comercial&#64;climabrasil.com.br · Telefone: (21) 3333-4444</main>",
);
assert.equal(fromHtml.email, "comercial@climabrasil.com.br");
assert.equal(fromHtml.phone, "2133334444");

const fromMobile = extractPublicEmailsAndPhones(
  "<p>Fale conosco: vendas@exemplo-clima.com.br</p><p>WhatsApp: +55 (11) 98888-7777</p>",
);
assert.equal(fromMobile.email, "vendas@exemplo-clima.com.br");
assert.equal(fromMobile.phone, "11988887777");

const fromStructuredData = extractPublicEmailsAndPhones(
  '<a href="mailto:contato@empresa.com.br">E-mail</a><a href="tel:+55(21)98888-1111">Ligar</a>' +
  '<script type="application/ld+json">{"@type":"LocalBusiness","email":"vendas@empresa.com.br","telephone":"+55 21 3333-4444"}</script>',
);
assert.equal(fromStructuredData.email, "contato@empresa.com.br");
assert.equal(fromStructuredData.phone, "21988881111");

const fromObfuscated = extractPublicEmailsAndPhones(
  "<p>comercial [at] arcondicionado [dot] com.br</p><p>21 2222-4444</p>",
);
assert.equal(fromObfuscated.email, "comercial@arcondicionado.com.br");
assert.equal(fromObfuscated.phone, "2122224444");

const multipleContacts = extractPublicContactMethods(
  '<a href="mailto:comercial@empresa.com.br">Comercial</a>' +
  '<a href="mailto:vendas@empresa.com.br">Vendas</a>' +
  '<p>Telefone: (21) 3333-4444 · WhatsApp: (21) 98888-7777</p>',
  "https://empresa.com.br/contato",
  "company_website",
);
assert.deepEqual(multipleContacts.emails.map((item) => item.value), [
  "comercial@empresa.com.br",
  "vendas@empresa.com.br",
]);
assert.deepEqual(multipleContacts.phones.map((item) => item.value), [
  "2133334444",
  "21988887777",
]);
assert.ok(multipleContacts.emails.every((item) =>
  item.sourceUrl === "https://empresa.com.br/contato" && item.sourceType === "company_website"
));

const fromTollFree = extractPublicEmailsAndPhones("<p>Central: 0800 123 4567 · Vendas: 4004-1234</p>");
assert.equal(fromTollFree.phone, "08001234567");

const pages = findPublicContactPageUrls(
  '<a href="/fale-conosco">Fale conosco</a><a href="https://outro-dominio.example/contato">Contato externo</a>',
  "https://empresa.com.br/",
  2,
);
assert.deepEqual(pages, ["https://empresa.com.br/fale-conosco"]);
assert.deepEqual(
  findPublicContactPageUrls('<a href="http://empresa.com.br/contato">Contato</a>', "https://empresa.com.br/"),
  ["https://empresa.com.br/contato"],
);

console.log("Radar enrichment: emails, telefones brasileiros, entidades HTML e páginas de contato conferidos.");
