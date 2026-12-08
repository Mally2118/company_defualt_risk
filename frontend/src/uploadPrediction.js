import {predict} from "./models.js";
export function uploadedPrediction(model,features,asOf,published){
 const missing=(model?.preprocess||[]).filter(p=>!Number.isFinite(features[p.name])).map(p=>p.name);
 if(!model)return {pd:null,factors:[],reason:"Нет проверенной модели для этих данных"};
 if(!asOf||!published||published>asOf)return {pd:null,factors:[],reason:"Отчётность ещё не опубликована на выбранную дату анализа"};
 if(missing.length)return {pd:null,factors:[],reason:"Для прогноза по загруженному отчёту отсутствуют необходимые признаки: "+missing.join(", ")};
 return predict(model,features,asOf);
}
