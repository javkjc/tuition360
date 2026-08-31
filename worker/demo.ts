import handler from "vinext/server/app-router-entry";

const demoWorker = {
  fetch: handler.fetch,
};

export { demoWorker };
export default demoWorker;
