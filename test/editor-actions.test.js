const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
function editorFixture(){
 const actions={};let collections=0,refreshes=0,renders=0;
 const context={state:{currentRecipe:{id:5,copy_lock_formula:false},editorMode:'draft'},viewRequestSequence:1,
  content:{querySelector:selector=>selector,querySelectorAll:()=>[]},
  bindAction:(selector,callback)=>actions[selector]=callback,bindActiveAdditiveTool(){},isResinBlendRecipe:()=>false,
  collectRecipe(recalculate=true){collections++;if(recalculate)throw Error('Invalid formula');return context.state.currentRecipe;},
  renderEditor:async()=>{renders++},refreshCalculationDisplay:()=>{refreshes++},showToast(){},
  api(){throw Error('Recalculate must not send a request');}
 };
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function bindEditor()'),source.indexOf('\nasync function renderImport()')),context);
 context.bindEditor();return{actions,context,counts:()=>({collections,refreshes,renders})};
}
test('recalculate updates locally once and never saves or rebuilds the editor',()=>{
 const f=editorFixture();f.context.collectRecipe=()=>f.context.state.currentRecipe;
 f.actions['#recalculate']();f.actions['#recalculate']();
 assert.deepEqual(f.counts(),{collections:0,refreshes:2,renders:0});
});
test('lock/unlock does not run formula validation',async()=>{
 const f=editorFixture();await f.actions['#toggleFormulaLock']();
 assert.equal(f.context.state.currentRecipe.copy_lock_formula,true);
 await f.actions['#toggleFormulaLock']();assert.equal(f.context.state.currentRecipe.copy_lock_formula,false);
 assert.deepEqual(f.counts(),{collections:2,refreshes:0,renders:2});
});
