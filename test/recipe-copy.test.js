const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('opening a copy is local and independent, with new row identities and correct locks',()=>{
 const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
 let opened;
 const context={structuredClone,showToast(){},suggestNextVersion:()=> 'v3',renderEditor:(id,recipe,mode)=>{opened={id,recipe,mode}}};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function openRecipeCopy('),source.indexOf('function bindRecipeListButtons()')),context);
 const recipe={id:8,current_version:'v2',status:'Published',ingredients:[{id:4,recipe_id:8,ingredient_name:'Sugar'}],steps:[{id:9,recipe_id:8,instruction_text:'Mix'}],resin_blend:{oils:[{grams:10}]}};
 for(const startNew of [false,true]){
  context.openRecipeCopy(recipe,startNew);
  assert.equal(opened.id,null);assert.equal(opened.recipe.id,undefined);
  assert.equal(opened.recipe.copy_lock_formula,!startNew);
  assert.equal(opened.recipe.copied_from_recipe_id,8);
  assert.equal(opened.recipe.ingredients[0].id,undefined);
  assert.equal(opened.recipe.steps[0].recipe_id,undefined);
  opened.recipe.ingredients[0].ingredient_name='Changed';opened.recipe.resin_blend.oils[0].grams=20;
  assert.equal(recipe.ingredients[0].ingredient_name,'Sugar');assert.equal(recipe.resin_blend.oils[0].grams,10);
 }
});
