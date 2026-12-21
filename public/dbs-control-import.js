/* DBS CONTROL · Importação em massa não destrutiva */
(function () {
    const pending = { rows: [], type: null };
    const CONFIG = {
        clientes:{key:'CNPJ / CPF',fields:['nome','nomeFantasia','cnpj','email','telefone','whatsapp','contato','contatoEmail','cep','logradouro','numero','complemento','bairro','cidade','uf','observacoes'],aliases:{nome:['nome','razao social','razao_social','cliente','empresa'],nomeFantasia:['nome fantasia','fantasia','nome_fantasia'],cnpj:['cnpj','cpf','documento'],email:['email','e-mail'],telefone:['telefone','fone'],whatsapp:['whatsapp','celular'],contato:['contato','responsavel','responsável','contato principal'],contatoEmail:['email contato','email responsavel','e-mail contato'],cep:['cep'],logradouro:['logradouro','endereco','endereço','endereco completo','rua'],numero:['numero','número'],complemento:['complemento'],bairro:['bairro'],cidade:['cidade','municipio','município'],uf:['uf','estado'],observacoes:['observacoes','observações','notas','observacao','observação']}},
        equipamentos:{key:'TAG ou número de série',fields:['cliente','tag','tipo','marca','modelo','serie','capacidade','tensao','tecnologia','fluido','compressor','ambiente','localizacao','dataInstalacao','ultimaManutencao','periodicidade','status','observacoes'],aliases:{cliente:['cliente','cliente proprietário','cliente proprietario','razao social','empresa','cnpj cliente'],tag:['tag','codigo tag','código tag','patrimonio','patrimônio','identificador'],tipo:['tipo','tipo equipamento','equipamento'],marca:['marca','fabricante'],modelo:['modelo'],serie:['serie','série','numero de serie','número de série'],capacidade:['capacidade','btu','btus','tr'],tensao:['tensao','tensão','voltagem'],tecnologia:['tecnologia','inverter','tecnologia inverter'],fluido:['fluido','fluido refrigerante','refrigerante'],compressor:['compressor'],ambiente:['ambiente','setor','local','localizacao','localização'],localizacao:['localizacao','localização','setor'],dataInstalacao:['data instalacao','data de instalação','instalacao','instalação'],ultimaManutencao:['ultima manutencao','última manutenção','ultima visita'],periodicidade:['periodicidade','periodicidade manutenção','frequencia','frequência'],status:['status','situacao','situação'],observacoes:['observacoes','observações','notas','observacao','observação']}},
        tecnicos:{key:'E-mail',fields:['nome','email','posicao','fone'],aliases:{nome:['nome','nome completo','tecnico','técnico'],email:['email','e-mail','login'],posicao:['posicao','posição','cargo','funcao','função'],fone:['fone','telefone','celular','whatsapp']}},
        servicos:{key:'Nome do serviço',fields:['nome','horas','valor'],aliases:{nome:['nome','servico','serviço','descricao','descrição'],horas:['horas','tempo','tempo estimado'],valor:['valor','preco','preço','valor tabela']}},
        pecas:{key:'SKU',fields:['sku','nome','qtd','custo','venda'],aliases:{sku:['sku','codigo','código','codigo peça','código peça'],nome:['nome','descricao','descrição','peca','peça'],qtd:['qtd','quantidade','estoque'],custo:['custo','preco custo','preço custo'],venda:['venda','preco venda','preço venda']}},
        vinculos:{key:'Cliente + TAG/Série',fields:['cliente','tag','serie','localizacao','observacoes'],aliases:{cliente:['cliente','cliente proprietário','cliente proprietario','razao social','empresa','cnpj cliente'],tag:['tag','codigo tag','código tag','patrimonio','identificador'],serie:['serie','série','numero de serie','número de série'],localizacao:['localizacao','localização','setor','ambiente'],observacoes:['observacoes','observações','notas']}}
    };
    const norm=v=>String(v??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
    const digits=v=>String(v??'').replace(/\D/g,'');
    const text=v=>String(v??'').trim();
    const money=v=>{if(typeof v==='number')return v;const n=Number(String(v||'').replace(/R\$|\s/g,'').replace(/\./g,'').replace(',','.'));return Number.isFinite(n)?n:0};
    const nextId=list=>list.reduce((m,x)=>Math.max(m,Number(x.id)||0),0)+1;
    function findColumn(headers,aliases){const hs=headers.map(norm);for(const a of aliases){const i=hs.indexOf(norm(a));if(i>=0)return headers[i]}const i=hs.findIndex(h=>aliases.some(a=>h.includes(norm(a))||norm(a).includes(h)));return i>=0?headers[i]:null}
    function mapRows(type,src){const cfg=CONFIG[type];return src.map((s,i)=>{const h=Object.keys(s),o={_linha:i+2};cfg.fields.forEach(f=>{const c=findColumn(h,cfg.aliases[f]);o[f]=c?text(s[c]):''});return o})}
    function csvParse(t){t=String(t||'').replace(/^\uFEFF/,'');const first=t.split(/\r?\n/).find(line=>line.trim())||'';const delimiter=(first.split(';').length>first.split(',').length)?';':',';const rows=[];let row=[],cell='',q=false;for(let i=0;i<t.length;i++){const c=t[i],n=t[i+1];if(c==='"'&&q&&n==='"'){cell+='"';i++;continue}if(c==='"'){q=!q;continue}if(c===delimiter&&!q){row.push(cell);cell='';continue}if((c==='\n'||c==='\r')&&!q){if(c==='\r'&&n==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';continue}cell+=c}row.push(cell);if(row.some(x=>x.trim()))rows.push(row);if(!rows.length)return[];const h=rows[0].map(x=>x.trim());return rows.slice(1).map(r=>Object.fromEntries(h.map((x,i)=>[x,r[i]??''])))}
    async function readFile(file){if(/\.csv$/i.test(file.name))return csvParse(await file.text());if(!window.XLSX)throw new Error('Leitor Excel ainda não carregou. Atualize a página e tente novamente.');const wb=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''})}
    function setMsg(m,ok){const e=document.getElementById('import-mensagem');if(e){e.textContent=m;e.style.color=ok?'#166534':'#b91c1c'}}
    function client(name){
        const n=norm(name),doc=digits(name),clients=Array.isArray(ERP_STATE.clientes)?ERP_STATE.clientes:[];
        if(!n)return null;
        if(doc.length===11||doc.length===14){
            const byDocument=clients.filter(c=>[c.cnpj,c.cpf,c.documento,c.document].some(value=>digits(value)===doc));
            if(byDocument.length===1)return byDocument[0];
            if(byDocument.length>1)return null;
        }
        const byName=clients.filter(c=>[c.nome,c.nomeFantasia,c.razaoSocial,c.razao_social].some(value=>norm(value)===n));
        return byName.length===1?byName[0]:null;
    }
    const key=(type,r)=>type==='clientes'?norm(digits(r.cnpj)||r.email||r.nome):type==='equipamentos'?(String(client(r.cliente)?.id??'cliente:'+norm(r.cliente))+'|'+norm(r.tag||r.serie)):type==='tecnicos'?norm(r.email):type==='servicos'?norm(r.nome):type==='pecas'?norm(r.sku):norm(client(r.cliente)?.id??r.cliente)+'|'+norm(r.tag||r.serie);
    function equipmentCandidates(r){
        const c=client(r.cliente);if(!c)return[];
        const tag=norm(r.tag),serie=norm(r.serie);
        return (Array.isArray(ERP_STATE.equipamentos)?ERP_STATE.equipamentos:[]).filter(e=>{
            const ownerId=e.clienteId??e.clientId??e.client_id;
            if(String(ownerId??'')!==String(c.id))return false;
            return !!((tag&&norm(e.tag||e.tag_code)===tag)||(serie&&norm(e.serie||e.serial_number)===serie));
        });
    }
    function equipment(r){const matches=equipmentCandidates(r);return matches.length===1?matches[0]:null}
    function recordKey(type,r){
        if(type!=='equipamentos')return key(type,r);
        const ownerId=r.clienteId??r.clientId??r.client_id??'';
        return String(ownerId)+'|'+norm(r.tag||r.tag_code||r.serie||r.serial_number);
    }
    // TAG e série são identificadores alternativos do mesmo ativo.
    // A checagem por cliente impede colisões entre filiais/clientes diferentes.
    function duplicateImportRows(rows,type){
        const seen=new Set(),duplicates=new Set();
        rows.forEach(r=>{
            const ownerId=client(r.cliente)?.id??'cliente:'+norm(r.cliente);
            const keys=type==='equipamentos'
                ? [r.tag?'tag:'+String(ownerId)+'|'+norm(r.tag):'',r.serie?'serie:'+String(ownerId)+'|'+norm(r.serie):''].filter(Boolean)
                : [key(type,r)].filter(Boolean);
            if(keys.some(k=>seen.has(k)))duplicates.add(r);
            keys.forEach(k=>seen.add(k));
        });
        return duplicates;
    }
    function esc(v){return text(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
    function render(rows,type){const f=CONFIG[type].fields,h=document.getElementById('import-preview-head'),b=document.getElementById('import-preview-body'),duplicates=duplicateImportRows(rows,type);h.innerHTML='<tr><th>Linha</th>'+f.map(x=>'<th>'+x+'</th>').join('')+'<th>Status</th></tr>';b.innerHTML=rows.slice(0,100).map(r=>{const dup=duplicates.has(r);return '<tr><td>'+r._linha+'</td>'+f.map(x=>'<td>'+esc(r[x])+'</td>').join('')+'<td><span class="badge '+(dup?'badge-corretiva':'badge-concluido')+'">'+(dup?'Duplicado':'OK')+'</span></td></tr>'}).join('');document.getElementById('import-contagem').textContent=rows.length>100?'Mostrando 100 de '+rows.length:rows.length+' registro(s)';document.getElementById('import-preview').style.display='block'}
    window.atualizarImportacaoUI=function(){const t=document.getElementById('import-tipo').value;document.getElementById('import-chave').textContent=CONFIG[t].key;pending.rows=[];pending.type=null;document.getElementById('import-preview').style.display='none';document.getElementById('import-resumo').style.display='none';document.getElementById('import-confirmar').disabled=true;setMsg('Escolha o arquivo. A base existente nunca será apagada.',true)}
    window.prepararImportacao=async function(e){const file=e.target.files?.[0];if(!file)return;try{const t=document.getElementById('import-tipo').value,s=await readFile(file);if(!s.length)throw new Error('A planilha está vazia.');const rows=mapRows(t,s);pending.rows=rows;pending.type=t;render(rows,t);const invalid=rows.filter(r=>!key(t,r));const dup=duplicateImportRows(rows,t).size;setMsg(invalid.length?'Existem linhas sem identificador obrigatório.':dup?'Existem identificadores duplicados dentro da planilha.':'Prévia pronta. Revise os registros e confirme a importação.',!invalid.length&&!dup);document.getElementById('import-confirmar').disabled=!!(invalid.length||dup)}catch(err){pending.rows=[];setMsg(err.message||'Falha ao ler arquivo.',false)}}
    function validate(rows,type){
        const errors=[],duplicates=duplicateImportRows(rows,type),matchedEquipmentIds=new Set();
        rows.forEach(r=>{
            const k=key(type,r);
            if(!k)errors.push('Linha '+r._linha+': identificador obrigatório ausente.');
            if(duplicates.has(r))errors.push('Linha '+r._linha+': TAG ou série duplicada na planilha para este cliente.');
            if(type==='equipamentos'){
                const owner=client(r.cliente),matches=owner?equipmentCandidates(r):[];
                if(!owner)errors.push('Linha '+r._linha+': cliente não encontrado ou ambíguo: '+r.cliente);
                if(matches.length>1)errors.push('Linha '+r._linha+': TAG/série corresponde a mais de um equipamento deste cliente; revise a planilha.');
                if(matches.length===1){
                    const id=String(matches[0].id);
                    if(matchedEquipmentIds.has(id))errors.push('Linha '+r._linha+': duas linhas da planilha apontam para o mesmo equipamento existente.');
                    matchedEquipmentIds.add(id);
                }
            }
            if(type==='vinculos'&&!client(r.cliente))errors.push('Linha '+r._linha+': cliente não encontrado ou ambíguo para o vínculo: '+r.cliente);
            if(type==='vinculos'&&client(r.cliente)&&equipmentCandidates(r).length===0)errors.push('Linha '+r._linha+': equipamento não encontrado dentro do cliente informado.');
            if(type==='vinculos'&&client(r.cliente)&&equipmentCandidates(r).length>1)errors.push('Linha '+r._linha+': TAG/série ambígua dentro do cliente informado.');
            if(type==='servicos'&&!r.nome)errors.push('Linha '+r._linha+': serviço sem descrição.');
            if(type==='pecas'&&!r.nome)errors.push('Linha '+r._linha+': peça sem descrição.');
        });
        return errors;
    }
    function mergeNonEmpty(target,data){Object.keys(data).forEach(k=>{const v=data[k];if(v!==''&&v!==null&&v!==undefined)target[k]=v})}
    window.desfazerUltimaImportacao=function(){try{const raw=localStorage.getItem('dbs_control_import_backup_v1');if(!raw)throw new Error('Nenhum backup de importação disponível.');const backup=JSON.parse(raw);if(!backup.type||!Array.isArray(backup.rows))throw new Error('Backup de importação inválido.');ERP_STATE[backup.type]=backup.rows;saveState();renderizarTudo();setMsg('Última importação desfeita com segurança. Os registros anteriores foram restaurados.',true);const box=document.getElementById('import-resumo');if(box){box.style.display='block';box.innerHTML='<div style="padding:12px;border:1px solid #fde68a;background:#fffbeb;border-radius:6px;font-size:12px;"><strong>Importação desfeita.</strong> A base anterior foi restaurada.</div>'}}catch(err){setMsg(err.message||'Não foi possível desfazer a importação.',false)}}
    window.confirmarImportacao=function(){const t=pending.type,rows=pending.rows;if(!t||!rows.length)return;const errors=validate(rows,t);if(errors.length){setMsg(errors.slice(0,8).join(' | ')+(errors.length>8?' | ...':''),false);return}if(t==='vinculos'){const backup=JSON.parse(JSON.stringify(ERP_STATE.equipamentos||[]));localStorage.setItem('dbs_control_import_backup_v1',JSON.stringify({type:'equipamentos',rows:backup}));let updated=0;rows.forEach(r=>{const c=client(r.cliente),e=equipment(r);if(c&&e){e.clienteId=c.id;mergeNonEmpty(e,{ambiente:r.localizacao,localizacao:r.localizacao,observacoes:r.observacoes});updated++;}});saveState();renderizarTudo();document.getElementById('import-resumo').style.display='block';document.getElementById('import-resumo').innerHTML='<div style="padding:12px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:6px;font-size:12px;"><strong>Vínculos atualizados.</strong> '+updated+' equipamento(s) foram vinculados ao cliente informado. Nenhum equipamento foi apagado.</div><button class="btn btn-secondary btn-sm" style="margin-top:8px;" onclick="desfazerUltimaImportacao()">Desfazer última operação</button>';setMsg('Relacionamentos atualizados com segurança.',true);pending.rows=[];document.getElementById('import-arquivo').value='';document.getElementById('import-confirmar').disabled=true;return;}const list=ERP_STATE[t],backup={type:t,rows:JSON.parse(JSON.stringify(list))};localStorage.setItem('dbs_control_import_backup_v1',JSON.stringify(backup));const map=new Map(list.map(x=>[recordKey(t,x),x]).filter(([k])=>k));let added=0,updated=0;rows.forEach(r=>{const k=key(t,r),x=t==='equipamentos'?equipment(r):map.get(k);let d;if(t==='clientes')d={nome:r.nome,nomeFantasia:r.nomeFantasia,cnpj:r.cnpj,email:r.email,telefone:r.telefone,whatsapp:r.whatsapp,contato:r.contato,contatoEmail:r.contatoEmail,cep:r.cep,logradouro:r.logradouro,numero:r.numero,complemento:r.complemento,bairro:r.bairro,cidade:r.cidade,uf:r.uf,endereco:[r.logradouro,r.numero,r.complemento,r.bairro,r.cidade,r.uf].filter(Boolean).join(', '),observacoes:r.observacoes};if(t==='equipamentos'){const c=client(r.cliente);d={clienteId:c.id,tag:r.tag||r.serie,tipo:r.tipo||'Split Hi-Wall',marca:r.marca,modelo:r.modelo,serie:r.serie,capacidade:r.capacidade,tensao:r.tensao,tecnologia:r.tecnologia,fluido:r.fluido,compressor:r.compressor,ambiente:r.ambiente,localizacao:r.localizacao,dataInstalacao:r.dataInstalacao,ultimaManutencao:r.ultimaManutencao,periodicidade:r.periodicidade,status:r.status||'Ativo',observacoes:r.observacoes}}if(t==='tecnicos')d={nome:r.nome,email:r.email.toLowerCase(),posicao:r.posicao||'Técnico HVAC Titular',fone:r.fone};if(t==='servicos')d={nome:r.nome,horas:money(r.horas),valor:money(r.valor)};if(t==='pecas'){const openingQty=r.qtd===''?0:Math.max(0,parseInt(r.qtd,10)||0);d={sku:r.sku,nome:r.nome,qtd:openingQty,opening_quantity:openingQty,opening_unit_cost_cents:r.custo===''?0:Math.max(0,Math.round(money(r.custo)*100)),custo:r.custo===''?'':money(r.custo),venda:r.venda===''?'':money(r.venda)}}if(x){mergeNonEmpty(x,d);updated++}else{list.push({id:nextId(list),...d});map.set(k,list[list.length-1]);added++}});saveState();renderizarTudo();document.getElementById('import-resumo').style.display='block';document.getElementById('import-resumo').innerHTML='<div style="padding:12px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:6px;font-size:12px;"><strong>Importação concluída.</strong> '+added+' adicionados · '+updated+' atualizados. Nenhum registro existente foi apagado. Campos vazios da planilha não sobrescreveram dados existentes.</div><button class="btn btn-secondary btn-sm" style="margin-top:8px;" onclick="desfazerUltimaImportacao()">Desfazer última importação</button>';setMsg('Base atualizada com segurança.',true);pending.rows=[];document.getElementById('import-arquivo').value='';document.getElementById('import-confirmar').disabled=true}
    window.baixarModeloImportacao=function(){const t=document.getElementById('import-tipo').value,c=CONFIG[t],csv=c.fields.join(';')+'\n'+c.fields.map(f=>f==='cnpj'?'00.000.000/0000-00':f==='email'?'nome@empresa.com.br':f==='qtd'?'0':f==='horas'?'2':['valor','custo','venda'].includes(f)?'0,00':'').join(';');const blob=new Blob(['\\ufeff'+csv],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='DBS_CONTROL_MODELO_'+t.toUpperCase()+'.csv';a.click();URL.revokeObjectURL(a.href)}
    function xlsx(){if(window.XLSX)return;const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';s.async=true;s.onload=()=>setMsg('Leitor Excel carregado. CSV também está disponível.',true);s.onerror=()=>setMsg('Leitor Excel indisponível; use CSV.',false);document.head.appendChild(s)} xlsx();
    document.addEventListener('DOMContentLoaded',()=>{atualizarImportacaoUI();const sel=document.getElementById('import-tipo');if(sel&&!Array.from(sel.options).some(o=>o.value==='vinculos')){const o=document.createElement('option');o.value='vinculos';o.textContent='Vínculos · Cliente ↔ Equipamento';sel.appendChild(o);}const title=document.querySelector('#tab-importacao h3');if(title)title.textContent='Central de Importação · Clientes, Equipamentos e Vínculos';const p=document.querySelector('#tab-importacao p');if(p)p.textContent='Importe e atualize sua base operacional por CSV ou Excel. Clientes, equipamentos, técnicos, serviços e peças são tratados sem apagar registros existentes. Use Vínculos para relacionar equipamentos a clientes mesmo quando os dados vierem em planilhas separadas.';});
})();
