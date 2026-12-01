/* DBS Control — conciliação e otimização de rotas PMOC.
   Funções puras; não grava dados nem solicita localização. */
(function (root) {
  'use strict';
  const list = value => Array.isArray(value) ? value : [];
  const text = value => (typeof value === 'string' || typeof value === 'number') ? String(value).trim() : '';
  const norm = value => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');
  const idOf = value => text(value && (value.id ?? value.siteId ?? value.site_id));
  const clientIdOf = value => text(value && (value.clienteId ?? value.client_id ?? value.clientId));
  const siteIdOf = value => text(value && (value.siteId ?? value.localId ?? value.site_id));
  const coordinate = (value, min, max) => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= min && number <= max ? number : null;
  };
  const hasCoordinates = value => Boolean(value
    && coordinate(value.lat ?? value.latitude ?? value.map_latitude, -90, 90) !== null
    && coordinate(value.lng ?? value.longitude ?? value.map_longitude, -180, 180) !== null);

  function parseAddressValue(value) {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try { return JSON.parse(trimmed); } catch (_) { return trimmed; }
    }
    return trimmed;
  }

  function addressObjectValue(value) {
    const raw = parseAddressValue(value);
    if (typeof raw === 'string') return raw;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
    const full = text(raw.texto ?? raw.enderecoCompleto ?? raw.endereco_completo
      ?? raw.formatted_address ?? raw.full_address ?? raw.fullAddress ?? raw.address_text);
    if (full) return full;
    const nested = raw.address ?? raw.endereco ?? raw.location ?? raw.localizacao;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const nestedAddress = addressObjectValue(nested);
      if (nestedAddress) return nestedAddress;
    }
    const parts = [
      raw.logradouro ?? raw.rua ?? raw.street ?? raw.street_name ?? raw.address_line_1,
      raw.numero ?? raw.number ?? raw.street_number,
      raw.complemento ?? raw.complement ?? raw.address_line_2,
      raw.bairro ?? raw.neighborhood ?? raw.district ?? raw.suburb,
      raw.cidade ?? raw.city ?? raw.municipio ?? raw.town,
      raw.uf ?? raw.state ?? raw.province ?? raw.state_code,
      raw.cep ?? raw.postal_code ?? raw.zip ?? raw.zip_code
    ].map(text).filter(Boolean);
    return parts.join(', ');
  }

  function addressFrom(record) {
    if (!record || typeof record !== 'object') return text(record);
    const directFields = [
      record.endereco, record.address_text, record.formatted_address, record.full_address,
      record.fullAddress, record.street_address, record.streetAddress, record.enderecoCompleto
    ];
    for (const direct of directFields) {
      const value = addressObjectValue(direct);
      if (value) return value;
    }
    for (const raw of [record.address_json, record.addressJson, record.endereco_json, record.address, record.endereco]) {
      const value = addressObjectValue(raw);
      if (value) return value;
    }
    return addressObjectValue(record);
  }

  function looksLikePostalAddress(value) {
    const candidate = text(value);
    if (candidate.length < 9) return false;
    const normalized = norm(candidate);
    const streetPrefix = /^(rua\b|r\.?\s|avenida\b|av\.?\s|estrada\b|est\.?\s|rodovia\b|rod\.?\s|alameda\b|travessa\b|tv\.?\s|praca\b|largo\b|viela\b|via\b)/.test(normalized);
    const numberedStreet = /\b\d{1,6}\b/.test(candidate)
      && candidate.split(/\s+/).filter(Boolean).length >= 3
      && (candidate.includes(',') || /\b(km|lote|quadra|s\/n|sn)\b/i.test(candidate));
    return streetPrefix || numberedStreet;
  }

  function nonEmptyMerge(previous, incoming) {
    const merged = { ...(previous || {}) };
    for (const [key, value] of Object.entries(incoming || {})) {
      if (value == null || value === '') continue;
      if (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) continue;
      merged[key] = value;
    }
    return merged;
  }

  function mergeSiteSources(...sources) {
    const byId = new Map();
    const withoutId = [];
    for (const source of sources) {
      for (const site of list(source)) {
        if (!site || typeof site !== 'object') continue;
        const id = idOf(site);
        if (!id) { withoutId.push(site); continue; }
        byId.set(id, byId.has(id) ? nonEmptyMerge(byId.get(id), site) : { ...site });
      }
    }
    return [...byId.values(), ...withoutId];
  }

  const terminal = order => /^(concluida|concluido|concluida com pendencia|cancelada|cancelado|finalizada|finalizado)$/.test(norm(order && (order.status ?? order.situacao ?? order.statusOS)));
  function matchesServiceType(order, selectedType) {
    const type = norm(selectedType);
    const value = norm(order && (order.tipo ?? order.type ?? order.tipoServico ?? order.service_name));
    if (type.includes('pmoc')) return /pmoc|preventiv/.test(value);
    if (type.includes('corretiva')) return /corretiv/.test(value);
    if (type.includes('visita')) return /visita.?tecnica/.test(value);
    if (type.includes('preventiva')) return /preventiv/.test(value) && !/pmoc/.test(value);
    if (type.includes('instalacao') || type.includes('start-up')) return /instal|start.?up/.test(value);
    if (type.includes('emergencial')) return /emergenc/.test(value);
    if (type.includes('inspecao')) return /inspec/.test(value);
    return value === type;
  }
  function monthOf(value) {
    const raw = text(value);
    const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (br) return br[3] + '-' + br[2];
    return raw.slice(0,7);
  }

  function buildCandidates(sites, clients, orders, competence, serviceType = 'PMOC Preventiva · Mensal') {
    const clientRows = list(clients);
    const clientMap = new Map(clientRows.map(row => [idOf(row), row]));
    const siteRows = mergeSiteSources(sites);
    const candidates = [];
    const review = [];
    const monthOrders = list(orders).filter(order => !order.excluidaEm && !order.arquivadaEm && !order.deleted_at && matchesServiceType(order, serviceType) && monthOf(order.data || order.createdAt || order.created_at) === competence);
    const activeSites = siteRows.filter(site => !/inativ|arquiv|cancelad/.test(norm(site.status ?? site.situacao ?? 'ativo')));
    const activeSiteIds = new Set(activeSites.map(idOf).filter(Boolean));
    const activeCountByClient = new Map();
    for (const site of activeSites) {
      const clientId = clientIdOf(site);
      if (clientId) activeCountByClient.set(clientId, (activeCountByClient.get(clientId) || 0) + 1);
    }
    const seenSites = new Set();

    for (const site of siteRows) {
      const siteId = idOf(site);
      const clientId = clientIdOf(site);
      const client = clientMap.get(clientId);
      const name = text(site.nome) || text(site.name) || 'Loja sem nome';
      if (!siteId || !clientId || !client) {
        review.push({ id: siteId || clientId || name, name, reason: 'Loja sem vínculo válido com cliente; revisar cadastro.' });
        continue;
      }
      if (!activeSiteIds.has(siteId) || seenSites.has(siteId)) continue;
      seenSites.add(siteId);

      const siteAddress = addressFrom(site);
      const nameAddress = !siteAddress && looksLikePostalAddress(name) ? name : '';
      const clientAddress = addressFrom(client);
      const activeSiteCount = activeCountByClient.get(clientId) || 0;
      const canUseClientAddress = activeSiteCount === 1;
      const address = siteAddress || nameAddress || (canUseClientAddress ? clientAddress : '');
      const addressSource = siteAddress ? 'site' : nameAddress ? 'site_name' : (address && canUseClientAddress ? 'client_single_site' : '');
      if (!address) {
        const ambiguousClientAddress = Boolean(clientAddress && activeSiteCount > 1);
        review.push({
          id: siteId, name, clientName: text(client.nome ?? client.name ?? client.trade_name),
          reason: ambiguousClientAddress
            ? 'O cliente possui endereço geral, mas tem várias lojas ativas. Informe o endereço específico desta filial para evitar posicionamento incorreto.'
            : 'Endereço da loja incompleto; não foi encontrado endereço postal no local nem no cadastro do cliente.'
        });
        continue;
      }

      const siteOrders = monthOrders.filter(order => siteIdOf(order) === siteId);
      const legacyAmbiguous = monthOrders.filter(order => clientIdOf(order) === clientId && !siteIdOf(order));
      const cancelled = siteOrders.filter(order => /cancelad/.test(norm(order.status)));
      const open = siteOrders.filter(order => !terminal(order) && !/cancelad/.test(norm(order.status)));
      const returns = /pmoc|preventiva/i.test(serviceType) ? siteOrders.filter(order => order.pmocResultado === 'retorno' || order.pmocPrecisaRetorno || norm(order.status).includes('retorno')) : [];
      const done = siteOrders.some(order => terminal(order) && !/cancelad/.test(norm(order.status)));
      if (cancelled.length && !open.length && !done && !returns.length) {
        review.push({ id: siteId, name, address, clientName: text(client.nome ?? client.name ?? client.trade_name), reason: 'Há OS deste tipo cancelada nesta competência; revisar o motivo antes de gerar uma nova OS.' });
        continue;
      }
      if (open.length && !returns.length) continue;
      if (done && !returns.length) continue;
      if (!siteOrders.length && legacyAmbiguous.length) {
        review.push({ id: siteId, name, address, clientName: text(client.nome ?? client.name ?? client.trade_name), reason: 'Existe OS deste tipo do cliente sem loja vinculada nesta competência; conciliar antes de emitir outra.' });
        continue;
      }
      const lat = coordinate(site.latitude ?? site.lat ?? site.map_latitude ?? site.location_lat, -90, 90);
      const lng = coordinate(site.longitude ?? site.lng ?? site.map_longitude ?? site.location_lng ?? site.long, -180, 180);
      candidates.push({
        id: siteId, siteId, clientId, name,
        clientName: text(client.nome ?? client.name ?? client.trade_name) || 'Cliente',
        address, addressSource, lat, lng,
        status: returns.length ? 'retorno' : 'pendente',
        reason: returns.length ? 'Retorno registrado nesta loja' : 'Sem OS deste tipo nesta loja na competência',
        existingOrderIds: siteOrders.map(order => text(order.id)).filter(Boolean)
      });
    }

    const sitesByClient = new Set(activeSites.map(clientIdOf).filter(Boolean));
    for (const client of clientRows) {
      const clientId = idOf(client);
      if (!sitesByClient.has(clientId)) review.push({ id: clientId, name: text(client.nome ?? client.name ?? client.trade_name) || 'Cliente sem loja', reason: 'Cliente sem loja/unidade ativa vinculada; não criar OS automaticamente.' });
    }
    return { candidates, review, competence, serviceType, sourceOrderCount: monthOrders.length };
  }

  const radians = degrees => degrees * Math.PI / 180;
  function distanceKm(a,b) {
    const dLat = radians(b.lat-a.lat), dLon = radians(b.lng-a.lng);
    const value = Math.sin(dLat/2)**2 + Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dLon/2)**2;
    return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1-value));
  }
  function optimize(stops, origin) {
    const remaining = list(stops).filter(hasCoordinates).map(stop => ({
      ...stop,
      lat: coordinate(stop.lat ?? stop.latitude, -90, 90),
      lng: coordinate(stop.lng ?? stop.longitude, -180, 180)
    }));
    const ordered = [];
    let cursor = hasCoordinates(origin)
      ? { lat: coordinate(origin.lat ?? origin.latitude, -90, 90), lng: coordinate(origin.lng ?? origin.longitude, -180, 180) }
      : null;
    if (!cursor && remaining.length > 1) {
      const center = remaining.reduce((sum, stop) => ({ lat: sum.lat + stop.lat / remaining.length, lng: sum.lng + stop.lng / remaining.length }), { lat: 0, lng: 0 });
      let centralIndex = 0, centralDistance = Infinity;
      remaining.forEach((stop, index) => { const distance = distanceKm(center, stop); if (distance < centralDistance) { centralDistance = distance; centralIndex = index; } });
      const first = remaining.splice(centralIndex, 1)[0];
      first.distanceFromPreviousKm = null;
      first.sequence = 1;
      ordered.push(first);
      cursor = first;
    }
    while (remaining.length) {
      let bestIndex = 0, bestDistance = Infinity;
      if (cursor) remaining.forEach((stop,index) => { const distance = distanceKm(cursor,stop); if (distance < bestDistance) { bestDistance=distance; bestIndex=index; } });
      const next = remaining.splice(bestIndex,1)[0];
      next.distanceFromPreviousKm = Number.isFinite(bestDistance) ? Math.round(bestDistance*10)/10 : null;
      next.sequence = ordered.length + 1;
      ordered.push(next); cursor = next;
    }
    return { stops:ordered, distanceEstimateKm:Math.round(ordered.reduce((sum,stop)=>sum+(stop.distanceFromPreviousKm||0),0)*10)/10, hasOrigin:Boolean(cursor && origin) };
  }
  root.DbsPmocRoutePlanner = { addressFrom, looksLikePostalAddress, mergeSiteSources, buildCandidates, distanceKm, hasCoordinates, optimize };
})(typeof window !== 'undefined' ? window : globalThis);
