package controller

func (s *Controller) registerKnowledgeRoutes(api *apiRouter) {
	readRoute(api, "/knowledge", s.action((*Controller).knowledgeOverview))
	api.PUT("/knowledge/settings", s.action((*Controller).knowledgeSettings))
	api.POST("/knowledge/test-model", s.action((*Controller).knowledgeTestModel))
	readRoute(api, "/knowledge/local-models", s.action((*Controller).knowledgeLocalModels))
	api.POST("/knowledge/local-models/pull", s.action((*Controller).knowledgePullModel))
	api.POST("/knowledge/bases", s.action((*Controller).knowledgeSaveBase))
	api.PUT("/knowledge/bases/:baseID", s.action((*Controller).knowledgeSaveBase))
	api.DELETE("/knowledge/bases/:baseID", s.action((*Controller).knowledgeDeleteBase))
	readRoute(api, "/knowledge/bases/:baseID/documents", s.action((*Controller).knowledgeDocuments))
	api.POST("/knowledge/bases/:baseID/documents", s.action((*Controller).knowledgeUpload))
	api.DELETE("/knowledge/bases/:baseID/documents/:docID", s.action((*Controller).knowledgeDeleteDocument))
	readRoute(api, "/knowledge/bases/:baseID/documents/:docID/preview", s.action((*Controller).knowledgePreview))
	readRoute(api, "/knowledge/bases/:baseID/documents/:docID/original", s.action((*Controller).knowledgeOriginal))
	api.POST("/knowledge/bases/:baseID/documents/:docID/reindex", s.action((*Controller).knowledgeReindex))
	api.POST("/knowledge/bases/:baseID/search", s.action((*Controller).knowledgeSearch))
}
