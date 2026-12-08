import test from "node:test";
import assert from "node:assert/strict";
import {uploadedPrediction} from "./src/uploadPrediction.js";
const model={preprocess:[{name:"x",low:0,high:2,median:1,scale:1}],terms:[[[0,0,1]]],coefficients:[1],intercept:0,calibration:[1,0],usable_from:"2025-01-01"};
test("uploaded report needs every used feature and a consistent publication date",()=>{
 assert.equal(uploadedPrediction(model,{},"2025-03-01","2025-02-01").pd,null);
 assert.equal(uploadedPrediction(model,{x:1},"2025-01-01","2025-02-01").pd,null);
 assert.equal(uploadedPrediction(model,{x:1},"2024-12-01","2024-11-01").pd,null);
 assert.equal(uploadedPrediction(null,{x:1},"2025-03-01","2025-02-01").pd,null);
 assert.equal(uploadedPrediction(model,{x:1},"2025-03-01","2025-02-01").pd,.5);
});
