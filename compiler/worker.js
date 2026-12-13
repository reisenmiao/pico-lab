import {createCompiler} from './driver.js';

let compile;
self.onmessage = async ({data: source}) => {
  const progress = message => self.postMessage({progress: message});
  try {
    compile ??= await createCompiler(progress);
    const {uf2, diagnostics} = await compile(source, progress);
    self.postMessage({uf2, diagnostics}, [uf2.buffer]);
  } catch (error) {
    self.postMessage({error: error.message || String(error)});
  }
};
