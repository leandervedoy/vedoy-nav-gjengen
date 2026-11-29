import test from 'node:test';import assert from 'node:assert/strict';import {budget,addDays,calendar} from '../verktoy-core.mjs';
const sample={rate:8300,children:[0,0,0],income:12000,other:0,rent:8000,power:900,extra:0,covered:0};
test('underskudd og direkte dekning',()=>{assert.equal(budget(sample).gap,5200);assert.equal(budget({...sample,covered:900}).gap,4300)});
test('barn og inntekt',()=>{assert.equal(budget({...sample,children:[1,0,0]}).living,12350);assert.equal(budget({...sample,income:30000}).gap,0)});
test('avvis ugyldige tall',()=>{assert.throws(()=>budget({...sample,income:-1}));assert.throws(()=>budget({...sample,covered:99999}));assert.throws(()=>budget({...sample,rate:NaN}))});
test('datoer',()=>{assert.equal(addDays('2026-12-22',21),'2027-01-12');assert.throws(()=>addDays('2026-02-30',1))});
test('kalender med to alarmer',()=>{const out=calendar({date:'2026-12-07',time:'23:00',lead:3,repeat:true,uid:'test',stamp:'20261129T120000Z'});assert.match(out,/DTSTART;TZID=Europe\/Oslo:20261207T230000/);assert.match(out,/RRULE:FREQ=WEEKLY;INTERVAL=2/);assert.equal((out.match(/BEGIN:VALARM/g)||[]).length,2)});
