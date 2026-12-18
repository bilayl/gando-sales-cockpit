import test from "node:test";
import assert from "node:assert/strict";
import { actionStatus, weighted, emptyMeta, classifyStage, included, forecast, totalKnown, snapshotDelta, monthSeries, emptyEconomic, reviewEconomics } from "../lib/pipeline-review.ts";
test("Forecast excludes unknown amounts and probabilities", () => {
  assert.equal(weighted(12000,.5),6000);
  assert.equal(weighted(null,.5),null);
  assert.equal(weighted(12000,null),null);
  assert.equal(weighted(12000,0),0);
});
test("Next steps distinguish missing, undated, overdue, upcoming", () => {
  const now=Date.parse("2026-12-09T12:00:00Z");
  assert.equal(actionStatus({nextStep:null,dueAt:null},now),"missing");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:null},now),"undated");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2026-12-08T12:00:00Z"},now),"late");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2026-12-12T12:00:00Z"},now),"week");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2027-01-01T12:00:00Z"},now),"planned");
});

const deal=(override={})=>({id:"1",title:"Test",company:"Test",owner:"AE",stage:"Négociation",pipeline:"Test",probability:.75,amount:null,annual:150000,contribution:45000,source:"Test",volume:500,closeDate:"2027-01-01",nextStep:"Relancer",dueAt:"2027-01-01T10:00:00Z",blockers:[],href:null,roomHref:null,crm:true,lifecycle:"open",meta:{...emptyMeta,launchDate:"2027-03-01",rampMonths:2},...override});
test("stages terminales malgré un statut HubSpot ouvert",()=>{assert.equal(classifyStage("Pas intéressé"),"lost");assert.equal(classifyStage("Contrat signé/Compte créé"),"signed");assert.equal(classifyStage("Caution créée"),"signed");assert.equal(classifyStage("Discovery réalisée"),"open");});
test("qualification et rattachement sans double comptage",()=>{assert.equal(included(deal({stage:"Prospects"})),false);assert.equal(included(deal({stage:"Contacté",meta:{...emptyMeta,qualification:"include"}})),true);assert.equal(included(deal({meta:{...emptyMeta,parentId:"2"}})),false);assert.equal(included(deal({lifecycle:"signed"})),false);});
test("montants inconnus ne deviennent pas des zéros",()=>{assert.equal(totalKnown([null,undefined]),null);assert.equal(totalKnown([0,null]),0);});
test("forecast central et montée en charge",()=>{const r=deal();assert.equal(forecast(r,"2027-02-01"),0);assert.equal(forecast(r,"2027-03-01"),4687.5);assert.equal(forecast(r,"2027-04-01"),9375);});
test("scénarios ne changent pas la probabilité des deals gagnés",()=>{const r=deal({lifecycle:"signed",actualActivation:"2027-03-01"});assert.equal(forecast(r,"2027-04-01","prudent"),12500);assert.equal(forecast(r,"2027-04-01","optimiste"),12500);});
test("scénarios et dates manquantes",()=>{const r=deal();assert.equal(forecast(r,"2027-03-01","prudent"),0);assert.equal(forecast(r,"2027-04-01","prudent"),3750);assert.equal(forecast(r,"2027-04-01","optimiste"),11250);assert.equal(forecast(deal({annual:null}),"2027-04-01"),null);assert.equal(forecast(deal({closeDate:null}),"2027-04-01"),null);});
test("date réelle Gando prioritaire",()=>assert.equal(forecast(deal({lifecycle:"signed",actualActivation:"2027-05-01"}),"2027-04-01"),0));
test("échéance du jour non en retard",()=>assert.equal(actionStatus(deal(),Date.parse("2027-01-01T19:00:00Z")),"week"));
test("historique rapproche entrées sorties et révisions",()=>{const before=[deal({id:"1",annual:100}),deal({id:"2",annual:200})],after=[deal({id:"1",annual:120}),deal({id:"2",annual:200,lifecycle:"signed"}),deal({id:"3",annual:60})];const d=snapshotDelta(before,after);assert.equal(d.signed,1);assert.equal(d.newCount,1);assert.equal(d.prior+d.added+d.revised+d.removed,d.current);});
test("horizon traverse les années",()=>assert.deepEqual(monthSeries(new Date("2026-12-18"),2),["2027-01-01","2027-02-01"]));

test("modèle économique détaillé : adoption, frais et coûts",()=>{
  const model={...emptyEconomic,eligibleMonthly:1000,adoptionPercent:50,averageDeposit:1000,ratePercent:2.5,partnerPercent:1,insurancePercent:1.14,paymentPercent:1.6,paymentFixed:.35,royalty:2,lossPercent:.5};
  const r=reviewEconomics(model);
  assert.equal(r.volume,500);
  assert.equal(r.monthlyRevenue,12500);
  assert.equal(r.annual,150000);
  assert.equal(Math.round(r.contribution),34140);
});
test("coûts non renseignés : contribution inconnue, pas une marge fictive",()=>{
  const model={...emptyEconomic,eligibleMonthly:1000,adoptionPercent:50,averageDeposit:1000,ratePercent:2.5};
  assert.equal(reviewEconomics(model).annual,150000);
  assert.equal(reviewEconomics(model).contribution,null);
  assert.equal(reviewEconomics({...model,averageDeposit:null}),null);
});
